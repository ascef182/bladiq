import { describe, expect, test } from "vitest";
import {
  bucketPerDay,
  bucketPerWeek,
  buildActivationFunnel,
  summarizeUsage,
  type BookingUsageRow,
} from "@/lib/services/platform-trends";

const TZ = "America/Sao_Paulo";
const DAY = 24 * 60 * 60 * 1000;
// Sexta-feira, 11/12/2026, 12:00 em Brasília (15:00 UTC).
const NOW = new Date("2026-12-11T15:00:00.000Z");

function ago(days: number, hourUtc = 15): Date {
  const base = new Date(NOW.getTime() - days * DAY);
  base.setUTCHours(hourUtc, 0, 0, 0);
  return base;
}

describe("bucketPerDay", () => {
  test("devolve exatamente N dias consecutivos terminando hoje, com zeros nos dias vazios", () => {
    const points = bucketPerDay([], 30, NOW, TZ);

    expect(points).toHaveLength(30);
    expect(points[29]?.key).toBe("2026-12-11");
    expect(points[0]?.key).toBe("2026-11-12");
    expect(points.every((point) => point.count === 0)).toBe(true);
  });

  test("conta cada data no dia certo do fuso de São Paulo, não no dia UTC", () => {
    // 02:30 UTC de 11/12 ainda é 23:30 de 10/12 em Brasília.
    const lateNight = new Date("2026-12-11T02:30:00.000Z");
    const points = bucketPerDay([lateNight, ago(0), ago(0)], 7, NOW, TZ);

    const byKey = Object.fromEntries(points.map((p) => [p.key, p.count]));
    expect(byKey["2026-12-10"]).toBe(1);
    expect(byKey["2026-12-11"]).toBe(2);
  });

  test("ignora datas fora da janela e rotula como dd/MM", () => {
    const points = bucketPerDay([ago(40), ago(1)], 7, NOW, TZ);

    expect(points.reduce((sum, p) => sum + p.count, 0)).toBe(1);
    expect(points[6]?.label).toBe("11/12");
    expect(points[5]?.count).toBe(1);
  });
});

describe("bucketPerWeek", () => {
  test("agrupa por semana que começa na segunda e devolve N semanas até a atual", () => {
    // 11/12/2026 é sexta: a semana atual começa na segunda 07/12.
    const points = bucketPerWeek([ago(0), ago(4), ago(5), ago(10)], 4, NOW, TZ);

    expect(points).toHaveLength(4);
    expect(points[3]?.key).toBe("2026-12-07");
    expect(points[2]?.key).toBe("2026-11-30");
    // Semana de 07/12: sexta 11/12 (hoje) e segunda 07/12 (4 dias atrás).
    // Semana de 30/11: domingo 06/12 (5 dias atrás, o domingo fecha a semana) e terça 01/12 (10 dias atrás).
    expect(points.map((p) => p.count)).toEqual([0, 0, 2, 2]);
  });
});

describe("summarizeUsage", () => {
  const rows: BookingUsageRow[] = [
    { organizationId: "a", createdAt: ago(1), status: "CONFIRMED" },
    { organizationId: "a", createdAt: ago(2), status: "CANCELLED" },
    { organizationId: "a", createdAt: ago(20), status: "COMPLETED" },
    { organizationId: "b", createdAt: ago(10), status: "NO_SHOW" },
    { organizationId: "c", createdAt: ago(45), status: "CONFIRMED" },
    { organizationId: "c", createdAt: ago(50), status: "CONFIRMED" },
  ];

  test("compara os últimos 30 dias com os 30 anteriores", () => {
    const usage = summarizeUsage(rows, NOW);

    expect(usage.bookingsLast30).toBe(4);
    expect(usage.bookingsPrev30).toBe(2);
    expect(usage.bookingsGrowthPercent).toBe(100);
  });

  test("não inventa variação quando o período anterior é zero", () => {
    const usage = summarizeUsage([rows[0]!], NOW);

    expect(usage.bookingsPrev30).toBe(0);
    expect(usage.bookingsGrowthPercent).toBeNull();
  });

  test("conta negócios ativos em 7 e em 30 dias (com reserva criada na janela)", () => {
    const usage = summarizeUsage(rows, NOW);

    expect(usage.activeOrganizations7d).toBe(1);
    expect(usage.activeOrganizations30d).toBe(2);
  });

  test("calcula taxa de cancelamento e de falta sobre as reservas dos últimos 30 dias", () => {
    const usage = summarizeUsage(rows, NOW);

    expect(usage.cancellationRatePercent).toBe(25);
    expect(usage.noShowRatePercent).toBe(25);
  });

  test("sem reservas no período, as taxas ficam nulas em vez de 0%", () => {
    const usage = summarizeUsage([], NOW);

    expect(usage.cancellationRatePercent).toBeNull();
    expect(usage.noShowRatePercent).toBeNull();
    expect(usage.topOrganizations).toEqual([]);
  });

  test("ranking: os 5 negócios com mais reservas nos últimos 30 dias, empate por id", () => {
    const many: BookingUsageRow[] = [];
    for (const [id, n] of [
      ["o1", 6],
      ["o2", 5],
      ["o3", 4],
      ["o4", 3],
      ["o5", 2],
      ["o6", 1],
      ["o0", 5],
    ] as const) {
      for (let i = 0; i < n; i += 1)
        many.push({
          organizationId: id,
          createdAt: ago(i % 20),
          status: "CONFIRMED",
        });
    }

    const usage = summarizeUsage(many, NOW);

    expect(usage.topOrganizations.map((o) => o.organizationId)).toEqual([
      "o1",
      "o0",
      "o2",
      "o3",
      "o4",
    ]);
    expect(usage.topOrganizations[0]?.count).toBe(6);
  });
});

describe("buildActivationFunnel", () => {
  test("mostra as quatro etapas com a contagem e o percentual sobre os cadastrados", () => {
    const funnel = buildActivationFunnel([
      { hasConnect: true, hasBooking: true, isPaying: true },
      { hasConnect: true, hasBooking: true, isPaying: false },
      { hasConnect: false, hasBooking: true, isPaying: false },
      { hasConnect: false, hasBooking: false, isPaying: false },
    ]);

    expect(funnel.map((s) => [s.label, s.count, s.percentOfTotal])).toEqual([
      ["Cadastrados", 4, 100],
      ["Conectaram o Stripe", 2, 50],
      ["Tiveram reserva", 3, 75],
      ["Assinam", 1, 25],
    ]);
  });

  test("sem negócios, tudo zero e sem divisão por zero", () => {
    const funnel = buildActivationFunnel([]);

    expect(funnel.every((s) => s.count === 0 && s.percentOfTotal === 0)).toBe(
      true,
    );
  });
});
