import { getStripe } from "@/lib/stripe";
import { db } from "@/lib/db";
import { getOrganizationById } from "@/lib/services/organization-service";
import { sanitizeError } from "@/lib/error-sanitizer";
import { toError } from "@/lib/services/booking-errors";
import { logger } from "@/lib/logger";

/** O Checkout do Stripe expira em no máximo 24h: depois disso nada segue aberto. */
const SESSION_MAX_LIFETIME_MS = 24 * 60 * 60 * 1000;

export type CheckoutSessionState = {
  status: "open" | "complete" | "expired" | "unknown";
  url: string | null;
};

/** Nunca lança: sem resposta do Stripe, o estado é "unknown". */
export async function readCheckoutSession(
  stripeAccount: string,
  sessionId: string,
): Promise<CheckoutSessionState> {
  try {
    const session = await getStripe().checkout.sessions.retrieve(
      sessionId,
      {},
      { stripeAccount },
    );
    return { status: session.status ?? "unknown", url: session.url ?? null };
  } catch (error) {
    logger({}).warn(
      { err: sanitizeError(toError(error)) },
      "booking.checkout_read_failed",
    );
    return { status: "unknown", url: null };
  }
}

export type Hold = {
  id: string;
  organizationId: string;
  stripeCheckoutSessionId: string | null;
  expiresAt: Date | null;
};

/**
 * - released: cancelada, horário livre;
 * - processing: o Checkout foi concluído, o resultado vem pelo webhook;
 * - unverified: não deu para confirmar com o Stripe, nada muda;
 * - unchanged: a reserva mudou no meio do caminho (ex.: foi paga).
 */
export type ReleaseOutcome =
  | "released"
  | "processing"
  | "unverified"
  | "unchanged";

/**
 * Libera um hold PENDING_PAYMENT só quando é certo que ele não será pago:
 * a sessão do Stripe é consultada (e expirada, se aberta) ANTES de cancelar.
 * Quem chama já autorizou (varredura do worker ou token da reserva).
 */
export async function releaseHold(
  hold: Hold,
  now = new Date(),
): Promise<ReleaseOutcome> {
  if (!hold.expiresAt) return "processing";
  const closed = await closeCheckoutSession(hold);
  if (closed === "processing") {
    await db.booking.updateMany({
      where: {
        id: hold.id,
        status: "PENDING_PAYMENT",
        stripeCheckoutSessionId: hold.stripeCheckoutSessionId,
      },
      data: { expiresAt: null },
    });
    return "processing";
  }
  const stillMayBeOpen =
    now.getTime() - hold.expiresAt.getTime() < SESSION_MAX_LIFETIME_MS;
  if (closed === "unverified" && stillMayBeOpen) return "unverified";

  // Condicionado ao que foi lido: um webhook que confirmou ou marcou como
  // "processando" nesse intervalo vence.
  const { count } = await db.booking.updateMany({
    where: {
      id: hold.id,
      status: "PENDING_PAYMENT",
      stripeCheckoutSessionId: hold.stripeCheckoutSessionId,
      expiresAt: { not: null },
    },
    data: { status: "CANCELLED", cancelledAt: now },
  });
  return count ? "released" : "unchanged";
}

async function closeCheckoutSession(
  hold: Hold,
): Promise<"closed" | "processing" | "unverified"> {
  const sessionId = hold.stripeCheckoutSessionId;
  if (!sessionId) return "closed";
  const organization = await getOrganizationById(hold.organizationId);
  const stripeAccount = organization?.stripeConnectAccountId;
  if (!stripeAccount) return "unverified";

  const session = await readCheckoutSession(stripeAccount, sessionId);
  if (session.status === "complete") return "processing";
  if (session.status === "expired") return "closed";
  if (session.status === "unknown") return "unverified";
  try {
    await getStripe().checkout.sessions.expire(
      sessionId,
      {},
      { stripeAccount },
    );
    return "closed";
  } catch (error) {
    logger({ bookingId: hold.id }).warn(
      { err: sanitizeError(toError(error)) },
      "booking.checkout_expire_failed",
    );
    return "unverified";
  }
}
