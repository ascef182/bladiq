"use server";

import { z } from "zod";
import { ActionError, publicTenantActionClient } from "@/lib/safe-action";
import { db } from "@/lib/db";
import { releaseHold } from "@/lib/services/hold-release-service";
import { notifyMatchingWaitlistEntries } from "@/lib/services/waitlist-service";
import { logger } from "@/lib/logger";
import { verifyBookingAccessToken } from "@/lib/booking-access-token";
import { revalidateBookingCaches } from "@/lib/services/booking-errors";

/** "Liberar horário" na página de status: a prova de posse é o token assinado. */
export const releaseBookingHold = publicTenantActionClient
  .inputSchema(
    z.object({
      bookingId: z.uuid(),
      token: z.string().min(1).max(128),
      expiresAt: z.number().int(),
    }),
  )
  .action(async ({ parsedInput }) => {
    const { bookingId, token, expiresAt } = parsedInput;
    if (!verifyBookingAccessToken(bookingId, expiresAt, token)) {
      throw new ActionError("Link inválido ou expirado.");
    }
    const booking = await db.booking.findUnique({ where: { id: bookingId } });
    if (!booking || booking.status !== "PENDING_PAYMENT") {
      throw new ActionError("Esta reserva não está aguardando pagamento.");
    }
    const outcome = await releaseHold(booking);
    if (outcome === "processing") {
      throw new ActionError("Seu pagamento já está sendo processado.");
    }
    // O webhook pode ter cancelado no meio do caminho: o horário está livre.
    const alreadyCancelled =
      outcome === "unchanged" &&
      (await db.booking.findUnique({ where: { id: bookingId } }))?.status ===
        "CANCELLED";
    if (outcome !== "released" && !alreadyCancelled) {
      throw new ActionError(
        "Não foi possível liberar o horário agora. Atualize a página e tente novamente.",
      );
    }
    revalidateBookingCaches();
    try {
      await notifyMatchingWaitlistEntries(booking);
    } catch (error) {
      // O horário já foi liberado: falha no aviso não vira erro para o cliente.
      logger({ bookingId }).error({ err: error }, "waitlist.notify_failed");
    }
    return { released: true };
  });
