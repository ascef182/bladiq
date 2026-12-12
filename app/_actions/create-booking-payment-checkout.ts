"use server";

import { publicTenantActionClient, ActionError } from "@/lib/safe-action";
import { getStripe } from "@/lib/stripe";
import { db } from "@/lib/db";
import { getTenantUrl } from "@/lib/tenant-host";
import { PLATFORM_FEE_RATE } from "@/lib/billing/plan-limits";
import {
  bookingStatusPath,
  verifyBookingAccessToken,
} from "@/lib/booking-access-token";
import { readCheckoutSession } from "@/lib/services/hold-release-service";
import { z } from "zod";

// Continuação de checkout de convidado (sem login): autorizado pelo tenant do
// host + token assinado da reserva + status PENDING_PAYMENT + janela de
// expiresAt. O id sozinho não basta: o retorno do Stripe carrega o link
// assinado da página de status, que permite ver e liberar a reserva.
export const createBookingPaymentCheckout = publicTenantActionClient
  .inputSchema(
    z.object({
      bookingId: z.uuid(),
      expiresAt: z.coerce.number().int(),
      token: z.string().min(1).max(128),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    if (
      !verifyBookingAccessToken(
        parsedInput.bookingId,
        parsedInput.expiresAt,
        parsedInput.token,
      )
    ) {
      throw new ActionError("Link inválido ou expirado.");
    }
    const booking = await db.booking.findUnique({
      where: { id: parsedInput.bookingId },
      include: { service: true },
    });
    if (booking?.status === "PENDING_PAYMENT" && !booking.expiresAt)
      throw new ActionError("Seu pagamento já está sendo processado.");
    if (
      !booking ||
      booking.status !== "PENDING_PAYMENT" ||
      !booking.expiresAt ||
      booking.expiresAt < new Date()
    )
      throw new ActionError("A reserva expirou. Escolha um horário novamente.");
    if (
      !ctx.organization.stripeConnectAccountId ||
      !ctx.organization.chargesEnabled
    )
      throw new ActionError("Pagamento online ainda não está disponível.");
    // onlinePaymentAmountInCents já vem calculado (deposit % + desconto de
    // cupom aplicados) de createBooking() — recalcular aqui a partir de
    // booking.priceInCents cru ignoraria qualquer cupom resgatado e cobraria
    // o preço cheio mesmo com desconto válido aplicado na criação.
    const amount = booking.onlinePaymentAmountInCents;
    if (!process.env.NEXT_PUBLIC_APP_URL)
      throw new ActionError("NEXT_PUBLIC_APP_URL não configurada.");
    // Uma cobrança aberta por reserva: reaproveita a sessão em vez de criar
    // uma segunda que o cliente também poderia pagar.
    if (booking.stripeCheckoutSessionId) {
      const existing = await readCheckoutSession(
        ctx.organization.stripeConnectAccountId,
        booking.stripeCheckoutSessionId,
      );
      if (existing.status === "open" && existing.url)
        return { id: booking.stripeCheckoutSessionId, url: existing.url };
      if (existing.status === "complete")
        throw new ActionError("Seu pagamento já está sendo processado.");
      if (existing.status === "unknown")
        throw new ActionError(
          "Não foi possível verificar o pagamento agora. Tente novamente.",
        );
    }
    // Pagou ou desistiu, o cliente volta para a mesma página (no subdomínio do
    // tenant), que lê a situação real no banco: a URL não afirma resultado.
    const returnUrl = getTenantUrl(
      ctx.organization.slug,
      bookingStatusPath(booking.id, booking.expiresAt.getTime()),
    );
    // Taxa da plataforma (PLATFORM_FEE_RATE) sobre o valor pago pelo cliente. Direct charge
    // (via header stripeAccount) já debita a taxa de processamento do
    // próprio Stripe da conta conectada do barbeiro — o application_fee_amount
    // é cobrado por cima disso, então o repasse líquido do barbeiro absorve
    // as duas taxas, como decidido com o owner.
    const applicationFeeAmount = Math.round(amount * PLATFORM_FEE_RATE);
    const session = await getStripe().checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          {
            price_data: {
              currency: booking.currency.toLowerCase(),
              unit_amount: amount,
              product_data: { name: booking.service.name },
            },
            quantity: 1,
          },
        ],
        payment_intent_data: { application_fee_amount: applicationFeeAmount },
        metadata: {
          kind: "booking",
          bookingId: booking.id,
          organizationId: ctx.organization.id,
        },
        success_url: returnUrl,
        cancel_url: returnUrl,
      },
      {
        stripeAccount: ctx.organization.stripeConnectAccountId,
        idempotencyKey: `booking-checkout-${booking.id}-${booking.stripeCheckoutSessionId ?? "first"}`,
      },
    );
    // Só grava se a reserva continua pendente: ela pode ter sido liberada
    // enquanto o Stripe criava a sessão. Um clique duplo devolve a mesma
    // sessão (idempotência), por isso o id novo também é aceito.
    const saved = await db.booking.updateMany({
      where: {
        id: booking.id,
        status: "PENDING_PAYMENT",
        OR: [
          { stripeCheckoutSessionId: booking.stripeCheckoutSessionId },
          { stripeCheckoutSessionId: session.id },
        ],
      },
      data: { stripeCheckoutSessionId: session.id },
    });
    if (saved.count === 0) {
      await getStripe().checkout.sessions.expire(
        session.id,
        {},
        { stripeAccount: ctx.organization.stripeConnectAccountId },
      );
      throw new ActionError("A reserva expirou. Escolha um horário novamente.");
    }
    return { id: session.id, url: session.url };
  });
