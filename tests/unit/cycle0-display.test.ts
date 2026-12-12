import { redactUrlToken } from "@/lib/redact-url";
import { sanitizeSentryEvent } from "@/lib/error-sanitizer";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { formatDateTimeInTenantTz, tenantDayWindow } from "@/lib/dates";
import { groupCustomerBookings } from "@/lib/booking/group-bookings";
import { derivePublicBookingState } from "@/lib/booking/public-state";
import {
  createBookingAccessToken,
  verifyBookingAccessToken,
} from "@/lib/booking-access-token";

// O servidor de produção roda em UTC: o teste força esse cenário.
const originalTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "UTC";
  process.env.BETTER_AUTH_SECRET ||= "secret-de-teste";
});
afterAll(() => {
  process.env.TZ = originalTz;
});

describe("horário exibido no fuso do estabelecimento", () => {
  const instant = new Date("2026-07-15T12:30:00.000Z");

  test.each([
    ["America/Sao_Paulo", "09:30"],
    ["America/Manaus", "08:30"],
    ["America/Noronha", "10:30"],
    ["Europe/Lisbon", "13:30"],
    ["Asia/Kolkata", "18:00"],
    ["Asia/Tokyo", "21:30"],
  ])("%s mostra %s", (timezone, time) => {
    expect(formatDateTimeInTenantTz(instant, timezone, "pt-BR")).toContain(
      time,
    );
  });

  test("respeita o horário de verão em vez de um deslocamento fixo", () => {
    expect(
      formatDateTimeInTenantTz(
        new Date("2026-01-15T12:30:00Z"),
        "Europe/Lisbon",
        "pt-BR",
      ),
    ).toContain("12:30");
  });

  test("a data muda junto quando o instante já é outro dia em UTC", () => {
    const text = formatDateTimeInTenantTz(
      new Date("2026-07-16T01:00:00Z"),
      "America/Sao_Paulo",
      "pt-BR",
    );
    expect(text).toContain("15");
    expect(text).toContain("22:00");
  });

  test("o dia da lista de espera é o dia civil do estabelecimento, não o do navegador", () => {
    const { from, to } = tenantDayWindow("2026-07-15", "Asia/Tokyo");
    expect(from.toISOString()).toBe("2026-07-14T15:00:00.000Z");
    expect(to.toISOString()).toBe("2026-07-15T14:59:59.999Z");
  });
});

describe("agrupamento de minhas reservas", () => {
  const now = new Date("2026-07-15T12:00:00Z");
  const item = (
    id: string,
    hours: number,
    status: "CONFIRMED" | "CANCELLED" | "PENDING_PAYMENT" | "COMPLETED",
  ) => ({
    id,
    status,
    startAt: new Date(now.getTime() + hours * 3_600_000),
  });

  test("cancelada no futuro não aparece em próximas", () => {
    const groups = groupCustomerBookings(
      [
        item("b", 48, "CONFIRMED"),
        item("x", 24, "CANCELLED"),
        item("a", 2, "PENDING_PAYMENT"),
        item("p", -24, "COMPLETED"),
      ],
      now,
    );
    expect(groups.upcoming.map((b) => b.id)).toEqual(["a", "b"]);
    expect(groups.past.map((b) => b.id)).toEqual(["p"]);
    expect(groups.cancelled.map((b) => b.id)).toEqual(["x"]);
  });
});

describe("estado público da reserva", () => {
  const now = new Date("2026-07-15T12:00:00Z");
  const future = new Date(now.getTime() + 60_000);
  const past = new Date(now.getTime() - 60_000);
  const pending = {
    status: "PENDING_PAYMENT",
    paymentStatus: "PENDING",
  } as const;

  test("só é 'paid' quando o banco registra o pagamento", () => {
    expect(
      derivePublicBookingState(
        { status: "CONFIRMED", paymentStatus: "PAID", expiresAt: null },
        null,
        now,
      ),
    ).toBe("paid");
    expect(
      derivePublicBookingState(
        { status: "CONFIRMED", paymentStatus: "NONE", expiresAt: null },
        null,
        now,
      ),
    ).toBe("confirmed");
  });

  test("Checkout concluído sem webhook ainda não é confirmação", () => {
    expect(
      derivePublicBookingState(
        { ...pending, expiresAt: future },
        "complete",
        now,
      ),
    ).toBe("processing");
  });

  test("hold sem prazo é pagamento em processamento", () => {
    expect(
      derivePublicBookingState(
        { ...pending, expiresAt: null },
        "complete",
        now,
      ),
    ).toBe("processing");
  });

  test("abandonado ou recusado dentro do prazo pode pagar de novo", () => {
    expect(
      derivePublicBookingState({ ...pending, expiresAt: future }, "open", now),
    ).toBe("awaiting_payment");
    expect(
      derivePublicBookingState({ ...pending, expiresAt: future }, null, now),
    ).toBe("awaiting_payment");
  });

  test("prazo vencido ou cancelada: inativa", () => {
    expect(
      derivePublicBookingState({ ...pending, expiresAt: past }, "expired", now),
    ).toBe("inactive");
    expect(
      derivePublicBookingState(
        { status: "CANCELLED", paymentStatus: "PENDING", expiresAt: past },
        null,
        now,
      ),
    ).toBe("inactive");
  });

  test("sem resposta do Stripe não afirma nada", () => {
    expect(
      derivePublicBookingState(
        { ...pending, expiresAt: future },
        "unknown",
        now,
      ),
    ).toBe("unverified");
  });
});

describe("token da página de status", () => {
  test("vale só para a reserva e a validade assinadas", () => {
    const { token, expiresAt } = createBookingAccessToken("reserva-a");
    expect(verifyBookingAccessToken("reserva-a", expiresAt, token)).toBe(true);
    expect(verifyBookingAccessToken("reserva-b", expiresAt, token)).toBe(false);
    expect(verifyBookingAccessToken("reserva-a", expiresAt + 1, token)).toBe(
      false,
    );
    expect(verifyBookingAccessToken("reserva-a", expiresAt, "x")).toBe(false);
  });

  test("token vencido é recusado", () => {
    const { token, expiresAt } = createBookingAccessToken(
      "reserva-a",
      Date.now() - 1000,
    );
    expect(verifyBookingAccessToken("reserva-a", expiresAt, token)).toBe(false);
  });
});

describe("token fora da telemetria", () => {
  test("remove o token da URL e mantém o resto", () => {
    expect(
      redactUrlToken("https://x.bladiq.com/booking/status?booking=1&token=abc&expires=2"),
    ).toBe("https://x.bladiq.com/booking/status?booking=1&token=redacted&expires=2");
  });

  test("não altera URL sem token", () => {
    expect(redactUrlToken("https://bladiq.com/find?q=a")).toBe("https://bladiq.com/find?q=a");
  });

  test("o evento do Sentry não leva o token na URL da requisição", () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      request: { url: "https://x.bladiq.com/waitlist/claim?token=abc", query_string: "token=abc" },
    });
    expect(JSON.stringify(event.request)).not.toContain("abc");
  });
});
