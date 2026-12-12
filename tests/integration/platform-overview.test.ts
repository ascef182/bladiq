import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import { createTestPrismaClient } from "../helpers/db";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { PLAN_LIMITS, PLATFORM_FEE_RATE } from "@/lib/billing/plan-limits";
import {
  getPlatformOverview,
  listOrganizationSummaries,
  recordPlatformFinanceView,
} from "@/lib/services/platform-admin-service";

/**
 * Painel do super admin com Postgres real: assinaturas, receita estimada,
 * repasse pelo Stripe Connect e volume pago online. O cálculo é restrito aos
 * negócios deste teste (organizationIds), então outros testes no mesmo banco
 * não interferem.
 */

// Cliente dono do banco (ignora RLS) só para semear e limpar; o serviço lê como a aplicação.
const owner = createTestPrismaClient();
const suffix = randomUUID().slice(0, 8);
const orgA = { id: randomUUID(), slug: `po-a-${suffix}` };
const orgB = { id: randomUUID(), slug: `po-b-${suffix}` };
const actorId = randomUUID();
const connectSecret = `acct_segredo_${suffix}`;
const NOW = new Date("2026-12-11T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

async function seedBooking(
  ctx: {
    locationId: string;
    staffId: string;
    serviceId: string;
    customerId: string;
  },
  data: {
    hoursFromBase: number;
    paymentMode: "ON_SITE" | "DEPOSIT" | "FULL_PREPAYMENT";
    paymentStatus: "NONE" | "PAID" | "PARTIALLY_REFUNDED" | "REFUNDED";
    received: number;
    refunded?: number;
    paidAt: Date | null;
  },
) {
  const startAt = new Date(NOW.getTime() + data.hoursFromBase * 60 * 60 * 1000);
  await owner.booking.create({
    data: {
      organizationId: orgA.id,
      ...ctx,
      startAt,
      endAt: new Date(startAt.getTime() + 30 * 60_000),
      status: "CONFIRMED",
      priceInCents: 10_000,
      currency: "BRL",
      paymentMode: data.paymentMode,
      paymentStatus: data.paymentStatus,
      paymentReceivedInCents: data.received,
      refundedAmountInCents: data.refunded ?? 0,
      paidAt: data.paidAt,
    },
  });
}

beforeAll(async () => {
  await owner.organization.create({
    data: {
      id: orgA.id,
      name: "Overview A",
      slug: orgA.slug,
      subscriptionStatus: "ACTIVE",
      subscriptionPlan: "SOLO",
      stripeConnectAccountId: connectSecret,
      chargesEnabled: true,
      createdAt: new Date(NOW.getTime() - 3 * DAY),
    },
  });
  await owner.organization.create({
    data: {
      id: orgB.id,
      name: "Overview B",
      slug: orgB.slug,
      subscriptionStatus: "PAST_DUE",
      subscriptionPlan: "EQUIPE",
      stripeConnectAccountId: `acct_pendente_${suffix}`,
      chargesEnabled: false,
      createdAt: new Date(NOW.getTime() - 40 * DAY),
    },
  });
  const location = await owner.location.create({
    data: {
      organizationId: orgA.id,
      name: "L",
      addressLine1: "Rua A, 1",
      postalCode: "01000-000",
      city: "São Paulo",
    },
  });
  const staff = await owner.staff.create({
    data: {
      organizationId: orgA.id,
      locationId: location.id,
      displayName: "P",
    },
  });
  const service = await owner.service.create({
    data: {
      organizationId: orgA.id,
      name: "Corte",
      durationMinutes: 30,
      priceInCents: 10_000,
    },
  });
  const customer = await owner.customer.create({
    data: {
      organizationId: orgA.id,
      name: "Cliente Overview",
      email: `cliente-${suffix}@example.com`,
    },
  });
  const ctx = {
    locationId: location.id,
    staffId: staff.id,
    serviceId: service.id,
    customerId: customer.id,
  };
  const recent = new Date(NOW.getTime() - 2 * DAY);

  // Entram: sinal de 50,00 com 10,00 devolvidos e pré-pagamento integral de 100,00.
  await seedBooking(ctx, {
    hoursFromBase: 1,
    paymentMode: "DEPOSIT",
    paymentStatus: "PARTIALLY_REFUNDED",
    received: 5000,
    refunded: 1000,
    paidAt: recent,
  });
  await seedBooking(ctx, {
    hoursFromBase: 2,
    paymentMode: "FULL_PREPAYMENT",
    paymentStatus: "PAID",
    received: 10_000,
    paidAt: recent,
  });
  // Ficam de fora: pago há 40 dias, sem pagamento online e com pagamento ainda pendente.
  await seedBooking(ctx, {
    hoursFromBase: 3,
    paymentMode: "FULL_PREPAYMENT",
    paymentStatus: "PAID",
    received: 99_900,
    paidAt: new Date(NOW.getTime() - 40 * DAY),
  });
  await seedBooking(ctx, {
    hoursFromBase: 4,
    paymentMode: "ON_SITE",
    paymentStatus: "NONE",
    received: 0,
    paidAt: null,
  });
});

afterAll(async () => {
  // A trilha de auditoria é append-only para a aplicação: só o dono do banco
  // consegue limpar as linhas deste teste.
  const ownerConnection = new Client({
    connectionString: inject("databaseUrl"),
  });
  await ownerConnection.connect();
  try {
    await ownerConnection.query('DELETE FROM "auditLog" WHERE "actorId" = $1', [
      actorId,
    ]);
  } finally {
    await ownerConnection.end();
  }
  await owner.booking.deleteMany({ where: { organizationId: orgA.id } });
  await owner.customer.deleteMany({ where: { organizationId: orgA.id } });
  await owner.service.deleteMany({ where: { organizationId: orgA.id } });
  await owner.staff.deleteMany({ where: { organizationId: orgA.id } });
  await owner.location.deleteMany({ where: { organizationId: orgA.id } });
  await owner.organization.deleteMany({
    where: { id: { in: [orgA.id, orgB.id] } },
  });
  await owner.$disconnect();
});

describe("getPlatformOverview (Postgres real)", () => {
  test("assinaturas, receita estimada e repasse dos dois negócios", async () => {
    const overview = await getPlatformOverview({
      now: NOW,
      organizationIds: [orgA.id, orgB.id],
    });

    expect(overview.totalOrganizations).toBe(2);
    expect(overview.subscriptions).toMatchObject({
      active: 1,
      pastDue: 1,
      trialing: 0,
      canceled: 0,
    });
    expect(overview.mrrInCents).toBe(PLAN_LIMITS.SOLO.priceInCents);
    expect(overview.mrrAtRiskInCents).toBe(PLAN_LIMITS.EQUIPE.priceInCents);
    expect(overview.growth).toEqual({ newLast7Days: 1, newLast30Days: 1 });
    expect(overview.connect).toEqual({
      connected: 2,
      chargesEnabled: 1,
      pendingSetup: 1,
      notConnected: 0,
    });
    expect(overview.usage.organizationsWithoutBookings).toBe(1);
  });

  test("a tabela de negócios mostra o número real de reservas (reserva é tabela de tenant, RLS não pode zerar)", async () => {
    const rows = await listOrganizationSummaries();
    const rowA = rows.find((row) => row.id === orgA.id);
    const rowB = rows.find((row) => row.id === orgB.id);

    expect(rowA?._count.bookings).toBe(4);
    expect(rowB?._count.bookings).toBe(0);
  });

  test("volume pago online: só os últimos 30 dias, com reembolso descontado e separado por modo", async () => {
    const overview = await getPlatformOverview({
      now: NOW,
      organizationIds: [orgA.id, orgB.id],
    });

    expect(overview.onlineVolume.depositInCents).toBe(4000);
    expect(overview.onlineVolume.fullInCents).toBe(10_000);
    expect(overview.onlineVolume.netInCents).toBe(14_000);
    expect(overview.onlineVolume.estimatedPlatformFeeInCents).toBe(
      Math.round(14_000 * PLATFORM_FEE_RATE),
    );
    expect(overview.onlineVolume.windowDays).toBe(30);
  });

  test("restringir aos negócios sem pagamento zera o volume (o filtro vale para as reservas também)", async () => {
    const overview = await getPlatformOverview({
      now: NOW,
      organizationIds: [orgB.id],
    });

    expect(overview.totalOrganizations).toBe(1);
    expect(overview.onlineVolume.netInCents).toBe(0);
    expect(overview.onlineVolume.estimatedPlatformFeeInCents).toBe(0);
  });

  test("a resposta não carrega e-mail, nome de cliente nem identificador do Stripe", async () => {
    const overview = await getPlatformOverview({
      now: NOW,
      organizationIds: [orgA.id, orgB.id],
    });
    const json = JSON.stringify(overview);

    expect(json).not.toContain(connectSecret);
    expect(json).not.toContain("acct_");
    expect(json).not.toContain("@example.com");
    expect(json).not.toContain("Cliente Overview");
  });
});

describe("recordPlatformFinanceView", () => {
  test("grava na trilha de auditoria quem abriu o financeiro, sem negócio associado", async () => {
    await recordPlatformFinanceView(actorId);

    const events = await runWithPlatformScope(() =>
      db.auditLog.findMany({ where: { actorId } }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "PLATFORM_FINANCE_VIEWED",
      entity: "PlatformDashboard",
      organizationId: null,
    });
  });
});
