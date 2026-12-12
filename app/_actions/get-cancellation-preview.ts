"use server";

import { z } from "zod";
import { ActionError, customerActionClient } from "@/lib/safe-action";
import { previewCancellationForCustomer } from "@/lib/services/cancellation-preview-service";
import { BookingCancelError } from "@/lib/services/booking-errors";

/** Consequências do cancelamento, mostradas antes de confirmar. Só leitura. */
export const getCancellationPreview = customerActionClient
  .inputSchema(z.object({ bookingId: z.uuid() }))
  .action(async ({ parsedInput, ctx }) => {
    try {
      return await previewCancellationForCustomer(
        parsedInput.bookingId,
        ctx.customer.id,
      );
    } catch (error) {
      if (error instanceof BookingCancelError) {
        throw new ActionError(error.message);
      }
      throw error;
    }
  });
