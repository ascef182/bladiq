import { db, runInTenantTransaction } from "@/lib/db";
import { requireTenantId, runWithPlatformScope } from "@/lib/tenant-context";
import {
  findOrCreateCustomerForUser,
  findOrCreateGuestCustomer,
} from "@/lib/services/customer-service";
import { assertOwned } from "@/lib/authz";
import { logAuditEvent } from "@/lib/services/audit-service";
import { logger } from "@/lib/logger";
import { enqueueWaitlistNotification } from "@/lib/notifications";
import {
  createBooking,
  type CreateBookingInput,
} from "@/lib/services/booking-service";
import { assertWaitlistCapacity } from "@/lib/services/booking-abuse-guard";
import {
  BlockedCustomerError,
  assertCustomerNotBlocked,
  assertIdentityNotBlocked,
  isIdentityBlocked,
} from "@/lib/services/customer-block";

/** Janela que o cliente tem pra reivindicar a vaga depois de avisado —
 * mesma ordem de grandeza do hold de pagamento (30min), mas maior porque
 * aqui depende de o cliente VER o e-mail, não só confirmar um checkout já
 * aberto. */
const WAITLIST_CLAIM_WINDOW_MS = 2 * 60 * 60 * 1000;

export type JoinWaitlistInput = {
  serviceId: string;
  staffId?: string; // null/undefined = qualquer profissional que executa o serviço
  desiredFrom: Date;
  desiredUntil: Date;
} & (
  | {
      customer: {
        name: string;
        email?: string;
        phone?: string;
        locale?: string;
      };
      customerUser?: undefined;
    }
  | {
      customerUser: {
        id: string;
        name: string;
        email: string;
        emailVerified: boolean;
      };
      customer?: undefined;
    }
);

type MatchableBooking = {
  serviceId: string;
  staffId: string;
  startAt: Date;
  endAt: Date;
};

/** Mesma checagem de "serviço ativo + staff executa o serviço" de
 * createBooking — duplicada deliberadamente aqui (não extraída) porque
 * joinWaitlist não cria um Booking, não faz sentido acoplar as duas
 * funções a uma assinatura de validação comum só por isso. */
async function assertServiceAndStaffEligible(
  serviceId: string,
  staffId?: string,
) {
  const service = await db.service.findUnique({ where: { id: serviceId } });
  if (!service?.isActive) throw new Error("Serviço indisponível.");
  if (staffId) {
    const staff = await db.staff.findUnique({ where: { id: staffId } });
    if (!staff?.isActive) throw new Error("Profissional indisponível.");
    const link = await db.staffService.findUnique({
      where: { staffId_serviceId: { staffId, serviceId } },
    });
    if (!link) throw new Error("Profissional não executa este serviço.");
  }
}

export async function joinWaitlist(input: JoinWaitlistInput) {
  if (input.desiredUntil <= input.desiredFrom) {
    throw new Error("Período desejado inválido.");
  }
  await assertServiceAndStaffEligible(input.serviceId, input.staffId);
  // BLQ-SEC-029: antes de findOrCreateGuestCustomer, para não criar linha de
  // cliente nem entrada na fila para um contato bloqueado.
  const identity = input.customerUser
    ? { userId: input.customerUser.id, email: input.customerUser.email }
    : { email: input.customer.email, phone: input.customer.phone };
  await assertIdentityNotBlocked(identity);
  const customer = input.customerUser
    ? await findOrCreateCustomerForUser(input.customerUser)
    : await findOrCreateGuestCustomer(input.customer);

  // BLQ-SEC-031: entrar de novo na mesma fila (mesmo cliente, serviço e profissional)
  // não cria outra entrada, que geraria uma oferta e um e-mail a mais por vaga.
  // Entrada ativa só tem a janela atualizada; uma já notificada fica como está.
  const existing = await db.waitlistEntry.findFirst({
    where: {
      customerId: customer.id,
      serviceId: input.serviceId,
      staffId: input.staffId ?? null,
      status: { in: ["ACTIVE", "NOTIFIED"] },
    },
  });
  if (existing) {
    if (existing.status === "NOTIFIED") return existing;
    return db.waitlistEntry.update({
      where: { id: existing.id },
      data: {
        desiredFrom: input.desiredFrom,
        desiredUntil: input.desiredUntil,
      },
    });
  }
  await assertWaitlistCapacity(identity);

  const entry = await db.waitlistEntry.create({
    data: {
      organizationId: requireTenantId(),
      serviceId: input.serviceId,
      staffId: input.staffId ?? null,
      customerId: customer.id,
      desiredFrom: input.desiredFrom,
      desiredUntil: input.desiredUntil,
    },
  });
  await logAuditEvent({
    entity: "WaitlistEntry",
    action: "WAITLIST_JOINED",
    entityId: entry.id,
  });
  return entry;
}

/** Único ponto sancionado para um cliente cancelar sua própria entrada —
 * posse revalidada aqui, mesmo padrão de cancelBookingForCustomer. */
export async function cancelWaitlistEntry(
  id: string,
  expectedCustomerId: string,
) {
  const existing = await db.waitlistEntry.findUnique({ where: { id } });
  assertOwned(
    existing,
    "customerId",
    expectedCustomerId,
    "Entrada não encontrada.",
  );
  if (existing.status === "CLAIMED") {
    throw new Error(
      "Esta entrada já resultou numa reserva — não há o que cancelar.",
    );
  }
  return db.waitlistEntry.update({
    where: { id },
    data: { status: "CANCELLED" },
  });
}

export function listWaitlistForCustomer(customerId: string) {
  return db.waitlistEntry.findMany({
    where: { customerId, status: { in: ["ACTIVE", "NOTIFIED"] } },
    include: { service: true, staff: true },
    orderBy: { createdAt: "desc" },
  });
}

/** Entradas ACTIVE compatíveis com o slot que acabou de ser liberado —
 * mesmo serviço, staff compatível (null na entrada = qualquer um) e janela
 * desejada sobrepondo o horário liberado. Ordenado por createdAt só pra
 * determinismo de notificação; quem efetivamente GANHA a vaga é decidido
 * por quem reivindica primeiro (createBooking + exclusion constraint), não
 * por esta ordem. */
export async function findMatchingWaitlistEntries(booking: MatchableBooking) {
  const entries = await db.waitlistEntry.findMany({
    where: {
      status: "ACTIVE",
      serviceId: booking.serviceId,
      OR: [{ staffId: null }, { staffId: booking.staffId }],
      desiredFrom: { lt: booking.endAt },
      desiredUntil: { gt: booking.startAt },
    },
    orderBy: { createdAt: "asc" },
    include: {
      customer: {
        select: { isBlocked: true, userId: true, email: true, phone: true },
      },
    },
  });
  // BLQ-SEC-029: quem foi bloqueado depois de entrar na fila não recebe
  // oferta de vaga. Checa a IDENTIDADE (usuário, e-mail, telefone), não só a
  // flag da linha: o mesmo contato pode ter mais de um Customer (convidado e
  // conta), e bloquear um não bloqueia o outro.
  const eligible = [];
  for (const entry of entries) {
    if (entry.customer.isBlocked) continue;
    if (await isIdentityBlocked(entry.customer)) continue;
    eligible.push(entry);
  }
  return eligible;
}

/** Avisa todas as entradas compatíveis de uma vez (não só a primeira) — a
 * constraint de exclusão do Booking decide quem ganha quando mais de uma
 * tentar reivindicar o mesmo slot (ver claimWaitlistSlot). Chamado de
 * dentro de cancelBooking. */
export async function notifyMatchingWaitlistEntries(
  booking: MatchableBooking & { id: string },
) {
  const matches = await findMatchingWaitlistEntries(booking);
  if (!matches.length) return;

  const notifyExpiresAt = new Date(Date.now() + WAITLIST_CLAIM_WINDOW_MS);
  await db.waitlistEntry.updateMany({
    where: { id: { in: matches.map((m) => m.id) } },
    data: {
      status: "NOTIFIED",
      notifiedAt: new Date(),
      notifyExpiresAt,
      offeredStaffId: booking.staffId,
      offeredStartAt: booking.startAt,
    },
  });
  for (const entry of matches) {
    try {
      await enqueueWithRetry({
        waitlistEntryId: entry.id,
        offerExpiresAt: notifyExpiresAt.getTime(),
      });
    } catch (error) {
      // Sem job não há e-mail: volta para a fila e concorre à próxima vaga.
      logger({ bookingId: booking.id }).error(
        { err: error },
        "waitlist.enqueue_failed",
      );
      await db.waitlistEntry.updateMany({
        where: { id: entry.id, status: "NOTIFIED", notifyExpiresAt },
        data: {
          status: "ACTIVE",
          notifiedAt: null,
          notifyExpiresAt: null,
          offeredStaffId: null,
          offeredStartAt: null,
        },
      });
    }
  }
  logger({ bookingId: booking.id, matchedCount: matches.length }).info(
    {},
    "waitlist.notified",
  );
}

const ENQUEUE_ATTEMPTS = 3;

/** O id do job é fixo: repetir é seguro mesmo se a resposta só se perdeu. */
async function enqueueWithRetry(
  job: Parameters<typeof enqueueWaitlistNotification>[0],
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await enqueueWaitlistNotification(job);
    } catch (error) {
      if (attempt >= ENQUEUE_ATTEMPTS) throw error;
    }
  }
}

/** Varredura de manutenção (job repetível do worker): NOTIFIED cujo prazo
 * passou volta pra ACTIVE — ainda está interessado, só perdeu a chance
 * NESSA oferta específica, não a fila como um todo. Mesmo padrão
 * cross-tenant de expireStaleHolds (Booking também é tenant-scoped e usa
 * bypass_rls do platform scope pra varredura global). */
export async function expireStaleWaitlistNotifications(now = new Date()) {
  return runWithPlatformScope(async () => {
    const result = await db.waitlistEntry.updateMany({
      where: { status: "NOTIFIED", notifyExpiresAt: { lt: now } },
      data: {
        status: "ACTIVE",
        notifiedAt: null,
        notifyExpiresAt: null,
        offeredStaffId: null,
        offeredStartAt: null,
      },
    });
    return result.count;
  });
}

/** Usado pelo worker de notificações — roda fora de contexto de tenant,
 * mesmo padrão de getBookingForNotification em booking-service.ts. */
export function getWaitlistEntryForNotification(waitlistEntryId: string) {
  return runWithPlatformScope(() =>
    db.waitlistEntry.findUnique({
      where: { id: waitlistEntryId },
      include: {
        service: true,
        customer: true,
        organization: true,
      },
    }),
  );
}

type ClaimCustomerIdentity =
  | {
      customer: {
        name: string;
        email?: string;
        phone?: string;
        locale?: string;
      };
    }
  | {
      customerUser: {
        id: string;
        name: string;
        email: string;
        emailVerified: boolean;
      };
    };

/**
 * Reivindica a vaga oferecida numa entrada NOTIFIED. Duas etapas
 * deliberadamente separadas:
 * 1. Dentro de runInTenantTransaction: flip atômico NOTIFIED -> CLAIMED
 *    guardado por status (updateMany where status=NOTIFIED, mesmo padrão
 *    de confirmBookingFromCheckoutSession) — evita duas tentativas
 *    concorrentes da MESMA entrada (ex.: duplo clique, dois tabs) lerem
 *    "ainda NOTIFIED" e as duas seguirem pra criar booking.
 * 2. Fora da transação: createBooking() sem modificação, deixando a
 *    exclusion constraint do Postgres (booking_no_overlap) decidir quem
 *    ganha o slot quando MAIS DE UMA entrada (de clientes diferentes)
 *    foi notificada pro mesmo horário liberado — não inventamos um lock
 *    novo pra isso, é exatamente o mecanismo que já protege createBooking
 *    no fluxo normal de reserva.
 */
export async function claimWaitlistSlot(
  waitlistEntryId: string,
  expectedCustomerId: string,
  identity: ClaimCustomerIdentity,
  /** Prazo da oferta que o link descreve; outra oferta invalida o link. */
  expectedOfferExpiresAt?: number,
) {
  // BLQ-SEC-029: antes do flip NOTIFIED -> CLAIMED, para a entrada não ficar
  // consumida por uma tentativa que será recusada.
  await assertCustomerNotBlocked(expectedCustomerId);
  const entry = await runInTenantTransaction(async (tx) => {
    const current = await tx.waitlistEntry.findUnique({
      where: { id: waitlistEntryId },
    });
    assertOwned(
      current,
      "customerId",
      expectedCustomerId,
      "Entrada não encontrada.",
    );
    if (
      current.status !== "NOTIFIED" ||
      !current.notifyExpiresAt ||
      current.notifyExpiresAt < new Date() ||
      !current.offeredStaffId ||
      !current.offeredStartAt ||
      (expectedOfferExpiresAt !== undefined &&
        current.notifyExpiresAt.getTime() !== expectedOfferExpiresAt)
    ) {
      throw new Error("Esta vaga não está mais disponível pra reivindicar.");
    }
    const flipped = await tx.waitlistEntry.updateMany({
      where: {
        id: waitlistEntryId,
        status: "NOTIFIED",
        notifyExpiresAt: current.notifyExpiresAt,
      },
      data: { status: "CLAIMED" },
    });
    if (flipped.count === 0) {
      throw new Error("Esta vaga não está mais disponível pra reivindicar.");
    }
    return current;
  });

  try {
    const booking = await createBooking({
      serviceId: entry.serviceId,
      staffId: entry.offeredStaffId!,
      startAt: entry.offeredStartAt!,
      source: "WAITLIST",
      ...identity,
    } as CreateBookingInput);
    await db.waitlistEntry.update({
      where: { id: waitlistEntryId },
      data: { claimedBookingId: booking.id },
    });
    await logAuditEvent({
      entity: "WaitlistEntry",
      action: "WAITLIST_CLAIMED",
      entityId: waitlistEntryId,
    });
    return booking;
  } catch (error) {
    // Outro cliente notificado pro mesmo slot (ou um reagendamento manual)
    // chegou primeiro — a entrada já virou CLAIMED (passo 1), mas sem
    // booking próprio; reverter pra EXPIRED evita que ela fique presa
    // como "reivindicada" sem nunca ter de fato gerado uma reserva.
    await db.waitlistEntry.update({
      where: { id: waitlistEntryId },
      data: { status: "EXPIRED" },
    });
    // Bloqueio surgido entre a pré-checagem e o createBooking: mensagem
    // neutra própria, não "horário já reservado por outra pessoa".
    if (error instanceof BlockedCustomerError) throw error;
    if (error instanceof Error) {
      throw new Error("Este horário já foi reservado por outra pessoa.");
    }
    throw error;
  }
}
