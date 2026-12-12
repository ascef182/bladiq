import { db } from "@/lib/db";

/**
 * BLQ-SEC-029 — Customer.isBlocked precisa ser aplicado no SERVIÇO, não só
 * na interface. Este módulo é o único ponto que decide "esta pessoa está
 * bloqueada neste negócio"; createBooking, joinWaitlist e claimWaitlistSlot
 * chamam daqui, então nenhuma action (logada, pública, fila, claim por
 * token) consegue contornar a regra escolhendo outro caminho.
 *
 * A mensagem é neutra de propósito: não confirma ao visitante anônimo que
 * aquele e-mail/telefone está na lista de bloqueio do negócio.
 */
export const BLOCKED_CUSTOMER_MESSAGE =
  "Não foi possível concluir o agendamento. Entre em contato com o estabelecimento.";

export class BlockedCustomerError extends Error {
  constructor() {
    super(BLOCKED_CUSTOMER_MESSAGE);
    this.name = "BlockedCustomerError";
  }
}

export type CustomerIdentity = {
  userId?: string | null;
  email?: string | null;
  phone?: string | null;
};

/** Menos que isso não identifica ninguém (evita casar "123" com "123"). */
const MIN_PHONE_DIGITS = 8;
/** Teto de segurança da varredura por telefone; lista de bloqueio é pequena. */
const MAX_BLOCKED_PHONES_SCANNED = 1000;

/** Só os dígitos: "+55 (11) 91234-5678" e "5511912345678" são o mesmo contato. */
export function normalizePhone(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}

/**
 * Verdadeiro se existe, NESTE tenant, um cliente bloqueado com o mesmo
 * usuário, e-mail (sem diferenciar maiúsculas) ou telefone (só dígitos).
 *
 * Limite conhecido: o telefone compara os dígitos inteiros, então o mesmo
 * número escrito com e sem DDI (55) não casa. Quem troca de e-mail E de
 * telefone vira, para o sistema, outra pessoa — bloqueio por contato não
 * é bloqueio por identidade civil.
 */
export async function isIdentityBlocked(
  identity: CustomerIdentity,
): Promise<boolean> {
  const email = identity.email?.trim();
  const matchers = [
    ...(identity.userId ? [{ userId: identity.userId }] : []),
    ...(email
      ? [{ email: { equals: email, mode: "insensitive" as const } }]
      : []),
  ];
  if (matchers.length > 0) {
    const hit = await db.customer.findFirst({
      where: { isBlocked: true, OR: matchers },
      select: { id: true },
    });
    if (hit) return true;
  }

  const phone = normalizePhone(identity.phone);
  if (phone.length < MIN_PHONE_DIGITS) return false;
  const blockedWithPhone = await db.customer.findMany({
    where: { isBlocked: true, phone: { not: null } },
    select: { phone: true },
    take: MAX_BLOCKED_PHONES_SCANNED,
  });
  return blockedWithPhone.some((c) => normalizePhone(c.phone) === phone);
}

export async function assertIdentityNotBlocked(
  identity: CustomerIdentity,
): Promise<void> {
  if (await isIdentityBlocked(identity)) throw new BlockedCustomerError();
}

/** Para fluxos que já têm o Customer resolvido (ex.: claim da fila). */
export async function assertCustomerNotBlocked(
  customerId: string,
): Promise<void> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    select: { isBlocked: true, userId: true, email: true, phone: true },
  });
  if (!customer) return;
  if (customer.isBlocked) throw new BlockedCustomerError();
  await assertIdentityNotBlocked(customer);
}
