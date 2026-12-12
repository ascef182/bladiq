import { describe, expect, test } from "vitest";
import { waitlistNotificationJobId } from "@/lib/notifications";

describe("identificador do aviso da fila", () => {
  test("uma oferta nova para a mesma pessoa gera outro envio", () => {
    const first = waitlistNotificationJobId({ waitlistEntryId: "e1", offerExpiresAt: 1000 });
    const second = waitlistNotificationJobId({ waitlistEntryId: "e1", offerExpiresAt: 2000 });

    expect(first).not.toBe(second);
  });

  test("repetir o envio da mesma oferta mantém o id e nunca usa dois-pontos", () => {
    const job = { waitlistEntryId: "e1", offerExpiresAt: 1000 };

    expect(waitlistNotificationJobId(job)).toBe(waitlistNotificationJobId(job));
    expect(waitlistNotificationJobId(job)).not.toContain(":");
  });
});
