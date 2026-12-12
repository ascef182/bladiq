import { db } from "@/lib/db";
import { requireTenantId } from "@/lib/tenant-context";
import { getOrganizationById } from "@/lib/services/organization-service";
import { readCheckoutSession } from "@/lib/services/hold-release-service";
import { verifyBookingAccessToken } from "@/lib/booking-access-token";
import { derivePublicBookingState } from "@/lib/booking/public-state";

/**
 * Leitura da página de status, dentro do tenant do host. Sem token válido (ou
 * reserva de outro estabelecimento) devolve null. Não expõe dados do cliente.
 */
export async function getBookingStatusView(input: {
  bookingId: string;
  token: string;
  expiresAt: number;
}) {
  if (
    !verifyBookingAccessToken(input.bookingId, input.expiresAt, input.token)
  ) {
    return null;
  }
  const booking = await db.booking.findUnique({
    where: { id: input.bookingId },
    include: { service: true, staff: true },
  });
  if (!booking || booking.organizationId !== requireTenantId()) return null;
  const organization = await getOrganizationById(booking.organizationId);
  if (!organization) return null;

  const session =
    booking.status === "PENDING_PAYMENT" &&
    booking.stripeCheckoutSessionId &&
    organization.stripeConnectAccountId
      ? await readCheckoutSession(
          organization.stripeConnectAccountId,
          booking.stripeCheckoutSessionId,
        )
      : null;

  return {
    state: derivePublicBookingState(
      booking,
      session?.status ?? null,
      new Date(),
    ),
    organizationName: organization.name,
    timezone: organization.timezone,
    locale: organization.defaultLocale,
    serviceName: booking.service.name,
    staffName: booking.staff.displayName,
    startAt: booking.startAt,
    holdExpiresAt: booking.expiresAt,
    priceInCents: booking.priceInCents,
    onlinePaymentAmountInCents: booking.onlinePaymentAmountInCents,
    currency: booking.currency,
  };
}
