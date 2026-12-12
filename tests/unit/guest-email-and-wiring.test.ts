import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  buildNotificationEmail,
  type NotificationBooking,
} from "@/lib/notifications";

/**
 * BLQ-SEC-031 — (1) o e-mail enviado a quem reservou SEM conta avisa que pode ser
 * ignorado por quem não fez a reserva; (2) as duas actions públicas de criação
 * passam pela taxa específica de criação ANTES de criar reserva ou entrar na fila.
 */

function booking(
  userId: string | null | undefined,
  locale = "pt",
): NotificationBooking {
  return {
    id: "b1",
    status: "CONFIRMED",
    rescheduleCount: 0,
    startAt: new Date("2026-08-10T09:00:00.000Z"),
    endAt: new Date("2026-08-10T09:30:00.000Z"),
    customer: {
      email: "terceiro@example.com",
      locale,
      ...(userId === undefined ? {} : { userId }),
    },
    service: { name: "Corte" },
    organization: {
      name: "Barbearia X",
      defaultLocale: locale,
      timezone: "America/Sao_Paulo",
    },
  };
}

describe("aviso no e-mail ao convidado", () => {
  test.each(["confirmation", "reminder"] as const)(
    "%s a convidado (sem conta) traz o aviso",
    (type) => {
      const email = buildNotificationEmail(
        { bookingId: "b1", type },
        booking(null),
      );
      expect(email?.text).toContain(
        "Recebeu este e-mail sem ter feito a reserva?",
      );
      expect(email?.html).toContain("nada será cobrado de você");
    },
  );

  test("em inglês também", () => {
    const email = buildNotificationEmail(
      { bookingId: "b1", type: "confirmation" },
      booking(null, "en"),
    );
    expect(email?.text).toContain("Got this email without making the booking?");
  });

  test("cliente com conta não recebe o aviso", () => {
    const email = buildNotificationEmail(
      { bookingId: "b1", type: "confirmation" },
      booking("user-1"),
    );
    expect(email?.text).not.toContain("sem ter feito a reserva");
    expect(email?.text).toContain("Barbearia X");
  });

  test("dado sem a informação de conta (undefined) não ganha o aviso", () => {
    const email = buildNotificationEmail(
      { bookingId: "b1", type: "confirmation" },
      booking(undefined),
    );
    expect(email?.text).not.toContain("sem ter feito a reserva");
  });
});

describe("taxa de criação nas actions públicas", () => {
  test.each([
    ["app/_actions/create-public-booking.ts", "createBooking("],
    ["app/_actions/join-public-waitlist.ts", "joinWaitlist("],
  ])("%s chama assertPublicCreateAllowed antes de %s", (file, sink) => {
    const source = readFileSync(file, "utf8");
    const guard = source.indexOf("await assertPublicCreateAllowed()");
    const effect = source.indexOf(`await ${sink}`);
    expect(guard).toBeGreaterThan(-1);
    expect(effect).toBeGreaterThan(guard);
  });
});
