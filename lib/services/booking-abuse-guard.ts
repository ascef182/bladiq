import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getClientIp, checkRateLimit } from "@/lib/rate-limit";
import { normalizeIpForRateLimit } from "@/lib/client-ip";
import { requireTenantId } from "@/lib/tenant-context";
import type { CustomerIdentity } from "@/lib/services/customer-block";

/**
 * BLQ-SEC-031 — proteção da reserva pública de convidado contra abuso e
 * automação, SEM exigir login. Camadas independentes, todas por negócio:
 *
 *  1. Taxa de CRIAÇÃO (reserva e fila) por IP/hora, IP/dia e por negócio/hora.
 *     As duas escalas por IP são a parte "adaptativa": quem insiste é limitado
 *     por um teto diário mesmo trocando de horário, e o IPv6 conta por /64.
 *  2. Teto de reservas em aberto por contato e de reservas aguardando pagamento
 *     por contato e por negócio (impede esgotar a agenda ou segurar horários).
 *  3. Teto de entradas ativas na fila por contato.
 *  4. Limite de e-mails automáticos a convidados por destinatário (impede usar o
 *     negócio para encher a caixa de terceiros).
 *
 * Limite de contato por e-mail/telefone é só um freio de velocidade: quem muda
 * de e-mail e de telefone a cada tentativa é contido pelas camadas 1 e 2 (negócio).
 */
export class BookingLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookingLimitError";
  }
}

export type AbuseLimits = {
  createPerIpPerHour: number;
  createPerIpPerDay: number;
  createPerOrgPerHour: number;
  activeFutureBookingsPerContact: number;
  pendingPaymentPerContact: number;
  pendingPaymentPerOrg: number;
  activeWaitlistEntriesPerContact: number;
  guestEmailsPerRecipientPerHour: number;
  guestEmailsPerRecipientPerDay: number;
};

export const BOOKING_ABUSE_LIMITS: Readonly<AbuseLimits> = {
  createPerIpPerHour: 8,
  createPerIpPerDay: 20,
  // Um negócio local não recebe centenas de reservas públicas por hora; este teto só
  // existe contra uma rede de IPs. Ele protege a agenda, não a disponibilidade do site.
  createPerOrgPerHour: 200,
  activeFutureBookingsPerContact: 3,
  pendingPaymentPerContact: 2,
  pendingPaymentPerOrg: 30,
  activeWaitlistEntriesPerContact: 3,
  guestEmailsPerRecipientPerHour: 3,
  guestEmailsPerRecipientPerDay: 6,
};

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const OPEN_BOOKING_STATUSES = [
  "CONFIRMED",
  "PENDING_PAYMENT",
  "PENDING",
] as const;

const TOO_MANY_REQUESTS =
  "Muitas tentativas de agendamento. Aguarde um pouco e tente novamente.";

/** Quem a identidade representa, para contar o que já está em aberto (usuário, e-mail, telefone idêntico). */
function contactFilter(identity: CustomerIdentity) {
  const email = identity.email?.trim();
  const phone = identity.phone?.trim();
  const matchers = [
    ...(identity.userId ? [{ userId: identity.userId }] : []),
    ...(email
      ? [{ email: { equals: email, mode: "insensitive" as const } }]
      : []),
    ...(phone ? [{ phone }] : []),
  ];
  return matchers.length > 0 ? { OR: matchers } : null;
}

function hashRecipient(email: string): string {
  return createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex")
    .slice(0, 32);
}

/**
 * Taxa de criação de reserva/fila pública. Lança BookingLimitError ao estourar.
 * IP desconhecido (cabeçalho ausente) não vira um balde global compartilhado, que
 * deixaria todo mundo no mesmo limite: nesse caso só valem os tetos do negócio.
 */
export async function assertPublicCreateAllowed(
  limits: Readonly<AbuseLimits> = BOOKING_ABUSE_LIMITS,
): Promise<void> {
  const organizationId = requireTenantId();
  const ip = normalizeIpForRateLimit(await getClientIp());
  const checks: Array<{ key: string; windowSeconds: number; max: number }> = [
    ...(ip === "unknown"
      ? []
      : [
          {
            key: `public-create:hour:${ip}:${organizationId}`,
            windowSeconds: HOUR,
            max: limits.createPerIpPerHour,
          },
          {
            key: `public-create:day:${ip}:${organizationId}`,
            windowSeconds: DAY,
            max: limits.createPerIpPerDay,
          },
        ]),
    {
      key: `public-create:org-hour:${organizationId}`,
      windowSeconds: HOUR,
      max: limits.createPerOrgPerHour,
    },
  ];
  for (const check of checks) {
    const { allowed } = await checkRateLimit(check.key, check);
    if (!allowed) {
      logger({ organizationId, window: check.key.split(":")[1] }).warn(
        {},
        "public_booking.abuse_suspected",
      );
      throw new BookingLimitError(TOO_MANY_REQUESTS);
    }
  }
}

/** Tetos de reservas em aberto, por contato e por negócio. Roda dentro do tenant (db com escopo e RLS). */
export async function assertBookingCapacity(
  identity: CustomerIdentity,
  limits: Readonly<AbuseLimits> = BOOKING_ABUSE_LIMITS,
): Promise<void> {
  const now = new Date();
  const pendingNow = {
    status: "PENDING_PAYMENT" as const,
    expiresAt: { gt: now },
  };

  const pendingInOrg = await db.booking.count({ where: pendingNow });
  if (pendingInOrg >= limits.pendingPaymentPerOrg) {
    throw new BookingLimitError(
      "Há muitas reservas aguardando pagamento neste momento. Tente novamente em alguns minutos.",
    );
  }

  const contact = contactFilter(identity);
  if (!contact) return;
  const [open, pending] = await Promise.all([
    db.booking.count({
      where: {
        status: { in: [...OPEN_BOOKING_STATUSES] },
        startAt: { gt: now },
        customer: contact,
      },
    }),
    db.booking.count({ where: { ...pendingNow, customer: contact } }),
  ]);
  if (pending >= limits.pendingPaymentPerContact) {
    throw new BookingLimitError(
      "Você já tem reservas aguardando pagamento. Conclua ou cancele uma delas antes de iniciar outra.",
    );
  }
  if (open >= limits.activeFutureBookingsPerContact) {
    throw new BookingLimitError(
      `Você já tem ${limits.activeFutureBookingsPerContact} agendamentos em aberto neste estabelecimento. Conclua ou cancele um deles para marcar outro.`,
    );
  }
}

/** Teto de entradas ativas na fila por contato. */
export async function assertWaitlistCapacity(
  identity: CustomerIdentity,
  limits: Readonly<AbuseLimits> = BOOKING_ABUSE_LIMITS,
): Promise<void> {
  const contact = contactFilter(identity);
  if (!contact) return;
  const active = await db.waitlistEntry.count({
    where: { status: { in: ["ACTIVE", "NOTIFIED"] }, customer: contact },
  });
  if (active >= limits.activeWaitlistEntriesPerContact) {
    throw new BookingLimitError(
      `Você já está em ${limits.activeWaitlistEntriesPerContact} filas de espera neste estabelecimento. Saia de uma delas para entrar em outra.`,
    );
  }
}

/**
 * Pode mandar o e-mail automático a este convidado (sem conta) agora? O endereço
 * foi digitado por quem reservou, sem prova de que é dele, então o envio é limitado
 * por destinatário (por negócio e entre negócios). Excedido: a reserva continua
 * valendo, só o e-mail não sai. Falha do limitador (Redis fora) não impede a reserva
 * nem trava o e-mail: nesse caso o envio segue, e o erro fica registrado.
 */
export async function canEmailGuest(
  email: string | null | undefined,
  limits: Readonly<AbuseLimits> = BOOKING_ABUSE_LIMITS,
): Promise<boolean> {
  if (!email) return false;
  const recipient = hashRecipient(email);
  const organizationId = requireTenantId();
  try {
    const perOrg = await checkRateLimit(
      `guest-email:hour:${organizationId}:${recipient}`,
      {
        windowSeconds: HOUR,
        max: limits.guestEmailsPerRecipientPerHour,
      },
    );
    const global = await checkRateLimit(`guest-email:day:${recipient}`, {
      windowSeconds: DAY,
      max: limits.guestEmailsPerRecipientPerDay,
    });
    if (!perOrg.allowed || !global.allowed) {
      logger({ organizationId }).warn({}, "guest_email.throttled");
      return false;
    }
    return true;
  } catch (error) {
    logger({ organizationId }).warn(
      { err: error },
      "guest_email.throttle_unavailable",
    );
    return true;
  }
}
