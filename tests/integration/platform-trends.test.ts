import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";
import { createTestPrismaClient } from "../helpers/db";
import {
  getPlatformTrends,
  listAuditEventPage,
  listOrganizationPage,
} from "@/lib/services/platform-admin-service";

/**
 * Paginação e tendências do painel do super admin com Postgres real. Tudo é
 * restrito aos negócios deste teste (organizationIds), então outros testes
 * no mesmo banco não interferem.
 */

const owner = createTestPrismaClient();
const suffix = randomUUID().slice(0, 8);
const NOW = new Date("2026-12-11T15:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const orgs = Array.from({ length: 3 }, (_, index) => ({
  id: randomUUID(),
  slug: `pt-${index}-${suffix}`,
  name: `Tendência ${index}`,
}));
const [orgA, orgB, orgC] = orgs as [
  (typeof orgs)[number],
  (typeof orgs)[number],
  (typeof orgs)[number],
];
const ids = orgs.map((org) => org.id);

async function seedBooking(
  ctx: {
    locationId: string;
    staffId: string;
    serviceId: string;
    customerId: string;
  },
  organizationId: string,
  slot: number,
  createdAt: Date,
  status: "CONFIRMED" | "CANCELLED" | "NO_SHOW",
) {
  const startAt = new Date(NOW.getTime() + (slot + 1) * 2 * 60 * 60 * 1000);
  await owner.booking.create({
    data: {
      organizationId,
      ...ctx,
      startAt,
      endAt: new Date(startAt.getTime() + 30 * MINUTE),
      status,
      priceInCents: 8000,
      currency: "BRL",
      createdAt,
    },
  });
}

async function seedTenantBase(organizationId: string) {
  const location = await owner.location.create({
    data: {
      organizationId,
      name: "L",
      addressLine1: "Rua A, 1",
      postalCode: "01000-000",
      city: "São Paulo",
    },
  });
  const staff = await owner.staff.create({
    data: { organizationId, locationId: location.id, displayName: "P" },
  });
  const service = await owner.service.create({
    data: {
      organizationId,
      name: "Corte",
      durationMinutes: 30,
      priceInCents: 8000,
    },
  });
  const customer = await owner.customer.create({
    data: {
      organizationId,
      name: "Cliente Tendência",
      email: `c-${organizationId.slice(0, 6)}-${suffix}@example.com`,
    },
  });
  return {
    locationId: location.id,
    staffId: staff.id,
    serviceId: service.id,
    customerId: customer.id,
  };
}

beforeAll(async () => {
  await owner.organization.create({
    data: {
      id: orgA.id,
      name: orgA.name,
      slug: orgA.slug,
      subscriptionStatus: "ACTIVE",
      subscriptionPlan: "SOLO",
      stripeConnectAccountId: `acct_a_${suffix}`,
      chargesEnabled: true,
      createdAt: new Date(NOW.getTime() - 3 * DAY),
    },
  });
  await owner.organization.create({
    data: {
      id: orgB.id,
      name: orgB.name,
      slug: orgB.slug,
      subscriptionStatus: "TRIALING",
      createdAt: new Date(NOW.getTime() - 20 * DAY),
    },
  });
  await owner.organization.create({
    data: {
      id: orgC.id,
      name: orgC.name,
      slug: orgC.slug,
      subscriptionStatus: "PAST_DUE",
      subscriptionPlan: "EQUIPE",
      stripeConnectAccountId: `acct_c_${suffix}`,
      chargesEnabled: false,
      createdAt: new Date(NOW.getTime() - 100 * DAY),
    },
  });

  const ctxA = await seedTenantBase(orgA.id);
  const ctxB = await seedTenantBase(orgB.id);
  // Negócio A: 3 reservas nos últimos 30 dias (uma cancelada) e 1 há 45 dias.
  await seedBooking(
    ctxA,
    orgA.id,
    0,
    new Date(NOW.getTime() - 1 * DAY),
    "CONFIRMED",
  );
  await seedBooking(
    ctxA,
    orgA.id,
    1,
    new Date(NOW.getTime() - 2 * DAY),
    "CANCELLED",
  );
  await seedBooking(
    ctxA,
    orgA.id,
    2,
    new Date(NOW.getTime() - 10 * DAY),
    "CONFIRMED",
  );
  await seedBooking(
    ctxA,
    orgA.id,
    3,
    new Date(NOW.getTime() - 45 * DAY),
    "CONFIRMED",
  );
  // Negócio B: 1 reserva (falta) há 5 dias.
  await seedBooking(
    ctxB,
    orgB.id,
    4,
    new Date(NOW.getTime() - 5 * DAY),
    "NO_SHOW",
  );

  // 25 eventos de auditoria do negócio A, um por minuto, do mais antigo ao mais novo.
  await owner.auditLog.createMany({
    data: Array.from({ length: 25 }, (_, index) => ({
      organizationId: orgA.id,
      entity: "PagingTest",
      action: "BOOKING_CREATED",
      entityId: `evt-${String(index).padStart(2, "0")}`,
      metadata: {},
      createdAt: new Date(NOW.getTime() - (25 - index) * MINUTE),
    })),
  });
});

afterAll(async () => {
  const ownerConnection = new Client({
    connectionString: inject("databaseUrl"),
  });
  await ownerConnection.connect();
  try {
    await ownerConnection.query(
      'DELETE FROM "auditLog" WHERE "organizationId" = ANY($1)',
      [ids],
    );
  } finally {
    await ownerConnection.end();
  }
  for (const organizationId of ids) {
    await owner.booking.deleteMany({ where: { organizationId } });
    await owner.customer.deleteMany({ where: { organizationId } });
    await owner.service.deleteMany({ where: { organizationId } });
    await owner.staff.deleteMany({ where: { organizationId } });
    await owner.location.deleteMany({ where: { organizationId } });
  }
  await owner.organization.deleteMany({ where: { id: { in: ids } } });
  await owner.$disconnect();
});

describe("listOrganizationPage", () => {
  test("pagina os negócios, do mais novo ao mais antigo, com total e número de páginas", async () => {
    const first = await listOrganizationPage({
      page: 1,
      pageSize: 2,
      organizationIds: ids,
    });
    const second = await listOrganizationPage({
      page: 2,
      pageSize: 2,
      organizationIds: ids,
    });

    expect(first.total).toBe(3);
    expect(first.pageCount).toBe(2);
    expect(first.items.map((o) => o.id)).toEqual([orgA.id, orgB.id]);
    expect(second.items.map((o) => o.id)).toEqual([orgC.id]);
  });

  test("traz as contagens reais de reservas por negócio na página (RLS não zera)", async () => {
    const page = await listOrganizationPage({
      page: 1,
      pageSize: 10,
      organizationIds: ids,
    });
    const byId = new Map(page.items.map((o) => [o.id, o._count.bookings]));

    expect(byId.get(orgA.id)).toBe(4);
    expect(byId.get(orgB.id)).toBe(1);
    expect(byId.get(orgC.id)).toBe(0);
  });

  test("página fora do intervalo vira a última; zero ou negativa vira a primeira", async () => {
    const beyond = await listOrganizationPage({
      page: 99,
      pageSize: 2,
      organizationIds: ids,
    });
    const below = await listOrganizationPage({
      page: 0,
      pageSize: 2,
      organizationIds: ids,
    });

    expect(beyond.page).toBe(2);
    expect(beyond.items.map((o) => o.id)).toEqual([orgC.id]);
    expect(below.page).toBe(1);
  });
});

describe("listAuditEventPage", () => {
  test("pagina os eventos do mais novo ao mais antigo, sem repetir nem pular nenhum", async () => {
    const pages = await Promise.all(
      [1, 2, 3].map((page) =>
        listAuditEventPage({ page, pageSize: 10, organizationIds: [orgA.id] }),
      ),
    );

    expect(pages[0]!.total).toBe(25);
    expect(pages[0]!.pageCount).toBe(3);
    expect(pages.map((p) => p.items.length)).toEqual([10, 10, 5]);
    const entityIds = pages.flatMap((p) => p.items.map((e) => e.entityId));
    expect(entityIds[0]).toBe("evt-24");
    expect(entityIds[24]).toBe("evt-00");
    expect(new Set(entityIds).size).toBe(25);
  });

  test("devolve o nome do negócio no evento", async () => {
    const page = await listAuditEventPage({
      page: 1,
      pageSize: 3,
      organizationIds: [orgA.id],
    });

    expect(
      page.items.every((event) => event.organizationName === orgA.name),
    ).toBe(true);
  });
});

describe("getPlatformTrends", () => {
  test("reservas por dia: 30 pontos, com cada reserva criada no dia certo", async () => {
    const trends = await getPlatformTrends({ now: NOW, organizationIds: ids });

    expect(trends.bookingsPerDay).toHaveLength(30);
    const byKey = Object.fromEntries(
      trends.bookingsPerDay.map((p) => [p.key, p.count]),
    );
    expect(byKey["2026-12-10"]).toBe(1);
    expect(byKey["2026-12-09"]).toBe(1);
    expect(byKey["2026-12-06"]).toBe(1);
    expect(byKey["2026-12-01"]).toBe(1);
    expect(trends.bookingsPerDay.reduce((sum, p) => sum + p.count, 0)).toBe(4);
  });

  test("novos negócios por semana: 12 semanas, e quem nasceu antes da janela fica de fora", async () => {
    const trends = await getPlatformTrends({ now: NOW, organizationIds: ids });

    expect(trends.newOrganizationsPerWeek).toHaveLength(12);
    // A (3 dias) e B (20 dias) entram; C foi criado há 100 dias, além das 12 semanas (84 dias).
    expect(
      trends.newOrganizationsPerWeek.reduce((sum, p) => sum + p.count, 0),
    ).toBe(2);
  });

  test("resumo de uso: variação, ativos, taxas e ranking com o nome do negócio", async () => {
    const trends = await getPlatformTrends({ now: NOW, organizationIds: ids });

    expect(trends.usage.bookingsLast30).toBe(4);
    expect(trends.usage.bookingsPrev30).toBe(1);
    expect(trends.usage.bookingsGrowthPercent).toBe(300);
    expect(trends.usage.activeOrganizations7d).toBe(2);
    expect(trends.usage.activeOrganizations30d).toBe(2);
    expect(trends.usage.cancellationRatePercent).toBe(25);
    expect(trends.usage.noShowRatePercent).toBe(25);
    expect(trends.topOrganizations[0]).toMatchObject({
      name: orgA.name,
      count: 3,
    });
    expect(trends.topOrganizations[1]).toMatchObject({
      name: orgB.name,
      count: 1,
    });
  });

  test("funil de ativação: cadastrados, Stripe conectado, com reserva e assinando", async () => {
    const trends = await getPlatformTrends({ now: NOW, organizationIds: ids });

    expect(trends.funnel.map((step) => [step.label, step.count])).toEqual([
      ["Cadastrados", 3],
      ["Conectaram o Stripe", 2],
      ["Tiveram reserva", 2],
      ["Assinam", 1],
    ]);
  });

  test("não vaza e-mail, nome de cliente nem id do Stripe", async () => {
    const trends = await getPlatformTrends({ now: NOW, organizationIds: ids });
    const serialized = JSON.stringify(trends);

    expect(serialized).not.toContain("@example.com");
    expect(serialized).not.toContain("Cliente Tendência");
    expect(serialized).not.toContain("acct_");
  });
});
