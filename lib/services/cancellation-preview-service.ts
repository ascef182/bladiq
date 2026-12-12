import { db } from "@/lib/db";
import { assertOwned } from "@/lib/authz";
import { getResolvedRules } from "@/lib/services/settings-service";
import { BookingCancelError } from "@/lib/services/booking-errors";
import { checkCancellation } from "@/lib/rules/policies/cancellation";
import {
  calculateRefundInCents,
  refundableBalanceInCents,
} from "@/lib/rules/policies/refund";

const CANCELLABLE = new Set(["PENDING_PAYMENT", "PENDING", "CONFIRMED"]);

/**
 * O que acontece se o cliente cancelar AGORA, para o diálogo de confirmação.
 * Só leitura, com as mesmas políticas de cancelBooking.
 */
export async function previewCancellationForCustomer(
  bookingId: string,
  expectedCustomerId: string,
  now = new Date(),
) {
  const booking = await db.booking.findUnique({ where: { id: bookingId } });
  assertOwned(
    booking,
    "customerId",
    expectedCustomerId,
    "Reserva não encontrada.",
    BookingCancelError,
  );
  const check = checkCancellation(booking, await getResolvedRules(), now);
  if (!CANCELLABLE.has(booking.status) || !check.allowed) {
    return {
      allowed: false,
      lateCancellation: false,
      refundInCents: 0,
      retainedInCents: 0,
      feeInCents: 0,
      currency: booking.currency,
    };
  }
  const refundInCents = calculateRefundInCents(booking, {
    cancelledByStaff: false,
    lateCancellation: check.lateCancellation,
  });
  return {
    allowed: true,
    lateCancellation: check.lateCancellation,
    refundInCents,
    retainedInCents: refundableBalanceInCents(booking) - refundInCents,
    feeInCents: check.feeInCents,
    currency: booking.currency,
  };
}
