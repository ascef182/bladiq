"use server";

import { publicTenantActionClient, ActionError } from "@/lib/safe-action";
import { assertPublicCreateAllowed } from "@/lib/services/booking-abuse-guard";
import { createBooking } from "@/lib/services/booking-service";
import { issueBookingUpload } from "@/lib/services/upload-grant-service";
import {
  bookingStatusPath,
  createBookingAccessToken,
} from "@/lib/booking-access-token";
import { createPublicBookingSchema } from "./create-public-booking.schemas";
import { getClientIp } from "@/lib/rate-limit";
import { verifyTurnstileToken } from "@/lib/turnstile";

const ROBOT_MESSAGE = "Não conseguimos confirmar que você não é um robô. Tente de novo.";

export const createPublicBooking = publicTenantActionClient
  .inputSchema(createPublicBookingSchema)
  .action(async ({ parsedInput }) => {
    const { turnstileToken, ...input } = parsedInput;
    if (!(await verifyTurnstileToken(turnstileToken, await getClientIp())))
      throw new ActionError(ROBOT_MESSAGE);
    try {
      // BLQ-SEC-031: taxa específica de criação (por IP/hora, IP/dia e por negócio).
      await assertPublicCreateAllowed();
      const booking = await createBooking(input);
      return {
        booking,
        upload: await issueBookingUpload(booking.id),
        statusPath: bookingStatusPath(booking.id),
        access: createBookingAccessToken(booking.id),
      };
    } catch (error) {
      if (error instanceof Error) throw new ActionError(error.message);
      throw error;
    }
  });
