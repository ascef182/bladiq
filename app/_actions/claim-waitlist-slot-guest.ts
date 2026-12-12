"use server";

import { z } from "zod";
import { ActionError, publicTenantActionClient } from "@/lib/safe-action";
import { db } from "@/lib/db";
import { claimWaitlistSlot } from "@/lib/services/waitlist-service";
import { issueBookingUpload } from "@/lib/services/upload-grant-service";
import { verifyWaitlistClaimToken } from "@/lib/waitlist-claim-token";
import { bookingStatusPath } from "@/lib/booking-access-token";

/**
 * Reivindicar a vaga SEM login, a partir do link assinado no e-mail de
 * notificação (lib/waitlist-claim-token.ts) — a prova de posse é o token,
 * não uma sessão. A identidade reaproveitada pra criar o booking é a do
 * próprio Customer já registrado quando o cliente entrou na fila (nunca
 * input novo do cliente nesta chamada) — mesma defesa contra spoofing de
 * findOrCreateGuestCustomer no wizard público.
 */
export const claimWaitlistSlotGuest = publicTenantActionClient
  .inputSchema(
    z.object({
      waitlistEntryId: z.uuid(),
      expiresAt: z.coerce.number(),
      token: z.string().min(1).max(200),
    }),
  )
  .action(async ({ parsedInput }) => {
    if (
      !verifyWaitlistClaimToken(
        parsedInput.waitlistEntryId,
        parsedInput.expiresAt,
        parsedInput.token,
      )
    ) {
      throw new ActionError("Link inválido ou expirado.");
    }
    const entry = await db.waitlistEntry.findUnique({
      where: { id: parsedInput.waitlistEntryId },
      include: { customer: true },
    });
    if (!entry) throw new ActionError("Entrada não encontrada.");
    // O token vale só para a oferta que o gerou, não para uma posterior.
    if (entry.notifyExpiresAt?.getTime() !== parsedInput.expiresAt) {
      throw new ActionError("Link inválido ou expirado.");
    }

    try {
      const booking = await claimWaitlistSlot(entry.id, entry.customerId, {
        customer: {
          name: entry.customer.name,
          email: entry.customer.email ?? undefined,
          phone: entry.customer.phone ?? undefined,
          locale: entry.customer.locale ?? undefined,
        },
      }, parsedInput.expiresAt);
      return { booking, upload: await issueBookingUpload(booking.id), statusPath: bookingStatusPath(booking.id) };
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
