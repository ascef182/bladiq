import type { BookingStatus, PaymentStatus } from "@/generated/prisma/client";
import type { CheckoutSessionState } from "@/lib/services/hold-release-service";

/** O que a página de status pode afirmar ao cliente. */
export type PublicBookingState =
  | "paid"
  | "confirmed"
  | "pending"
  | "processing"
  | "awaiting_payment"
  | "unverified"
  | "inactive";

/**
 * Puro. "paid" só quando o BANCO registra o pagamento (escrito pelo webhook);
 * o estado da sessão do Stripe apenas refina o que ainda está pendente.
 */
export function derivePublicBookingState(
  booking: {
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    expiresAt: Date | null;
  },
  session: CheckoutSessionState["status"] | null,
  now: Date,
): PublicBookingState {
  if (booking.status === "CONFIRMED" || booking.status === "COMPLETED") {
    return booking.paymentStatus === "PAID" ? "paid" : "confirmed";
  }
  if (booking.status === "PENDING") return "pending";
  if (booking.status !== "PENDING_PAYMENT") return "inactive";
  if (!booking.expiresAt || session === "complete") return "processing";
  if (session === "unknown") return "unverified";
  if (session === "expired" || booking.expiresAt <= now) return "inactive";
  return "awaiting_payment";
}
