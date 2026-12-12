import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { createBooking } from "@/lib/services/booking-service";
import {
  consumeBookingUploadGrant,
  issueBookingUploadGrants,
  releaseBookingUploadGrant,
} from "@/lib/services/upload-grant-service";
import { MAX_BOOKING_REFERENCE_PHOTOS } from "@/lib/media-upload-policy";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";

/**
 * BLQ-SEC-008 — grants de uso único para upload de foto de referência, contra
 * Postgres real (RLS, FK composta e UPDATE condicional rodam de verdade).
 */

const orgA = { id: randomUUID(), slug: `grant-a-${randomUUID().slice(0, 8)}` };
const orgB = { id: randomUUID(), slug: `grant-b-${randomUUID().slice(0, 8)}` };
const ctx: Record<"A" | "B", { staffId: string; serviceId: string }> = {
  A: { staffId: "", serviceId: "" },
  B: { staffId: "", serviceId: "" },
};

const MONDAY = futureMondayISO();

async function seed(org: { id: string }, key: "A" | "B") {
  const location = await db.location.create({
    data: {
      organizationId: org.id,
      name: "Filial",
      addressLine1: "Str 1",
      postalCode: "10115",
      city: "Berlin",
    },
  });
  const staff = await db.staff.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      displayName: "Ana",
    },
  });
  const service = await db.service.create({
    data: {
      organizationId: org.id,
      name: "Corte",
      durationMinutes: 30,
      priceInCents: 3000,
      paymentMode: "ON_SITE",
    },
  });
  await db.staffService.create({
    data: { organizationId: org.id, staffId: staff.id, serviceId: service.id },
  });
  await db.staffWorkingHours.create({
    data: {
      organizationId: org.id,
      staffId: staff.id,
      weekday: 1,
      startTime: "00:00",
      endTime: "23:59",
    },
  });
  ctx[key] = { staffId: staff.id, serviceId: service.id };
}

// Cada reserva usa um horário próprio (8h a 17h UTC) e, esgotadas as horas de uma
// segunda-feira, passa para a seguinte (a janela de antecedência é de 60 dias).
let bookingCounter = 0;
function nextSlot(): Date {
  const n = bookingCounter++;
  const monday = new Date(`${MONDAY}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() + 7 * Math.floor(n / 10));
  return futureMondayAt(8 + (n % 10), monday.toISOString().slice(0, 10));
}

async function newBooking(org: { id: string }, key: "A" | "B") {
  const startAt = nextSlot();
  return runWithTenant(org.id, () =>
    createBooking({
      serviceId: ctx[key].serviceId,
      staffId: ctx[key].staffId,
      startAt,
      customer: {
        name: `Cliente ${bookingCounter}`,
        email: `cliente${bookingCounter}-${key}@example.com`,
      },
    }),
  );
}

const issue = (org: { id: string }, bookingId: string, count?: number) =>
  runWithTenant(org.id, () => issueBookingUploadGrants(bookingId, count));
const consume = (org: { id: string }, bookingId: string, grant: string) =>
  runWithTenant(org.id, () => consumeBookingUploadGrant(bookingId, grant));

beforeAll(async () => {
  await prisma.organization.create({
    data: { id: orgA.id, name: "Grant A", slug: orgA.slug },
  });
  await prisma.organization.create({
    data: { id: orgB.id, name: "Grant B", slug: orgB.slug },
  });
  await runWithPlatformScope(async () => {
    await seed(orgA, "A");
    await seed(orgB, "B");
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    for (const id of [orgA.id, orgB.id]) {
      await db.uploadGrant.deleteMany({ where: { organizationId: id } });
      await db.booking.deleteMany({ where: { organizationId: id } });
      await db.customer.deleteMany({ where: { organizationId: id } });
      await db.staffWorkingHours.deleteMany({ where: { organizationId: id } });
      await db.staffService.deleteMany({ where: { organizationId: id } });
      await db.service.deleteMany({ where: { organizationId: id } });
      await db.staff.deleteMany({ where: { organizationId: id } });
      await db.location.deleteMany({ where: { organizationId: id } });
    }
  });
  await prisma.organization.deleteMany({
    where: { id: { in: [orgA.id, orgB.id] } },
  });
  await prisma.$disconnect();
});

describe("emissão", () => {
  test("emite um grant por foto, no máximo o teto de fotos, todos distintos", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 99);
    expect(grants).toHaveLength(MAX_BOOKING_REFERENCE_PHOTOS);
    expect(new Set(grants).size).toBe(grants.length);
    expect(grants.every((g) => g.length >= 40)).toBe(true);
  });

  test("expira em 15 minutos", async () => {
    const booking = await newBooking(orgA, "A");
    const before = Date.now();
    const { expiresAt } = await issue(orgA, booking.id, 1);
    const minutes = (expiresAt - before) / 60_000;
    expect(minutes).toBeGreaterThan(14.9);
    expect(minutes).toBeLessThanOrEqual(15.01);
  });

  test("o segredo não é gravado: o banco guarda só o SHA-256", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 2);
    const rows = await runWithPlatformScope(() =>
      db.uploadGrant.findMany({ where: { bookingId: booking.id } }),
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(grants).not.toContain(row.tokenHash);
      expect(JSON.stringify(row)).not.toContain(grants[0]);
      expect(JSON.stringify(row)).not.toContain(grants[1]);
      expect(row.purpose).toBe("BOOKING_REFERENCE");
      expect(row.usedAt).toBeNull();
    }
  });

  test("não emite grant para reserva de outro negócio (FK composta)", async () => {
    const bookingOfA = await newBooking(orgA, "A");
    await expect(issue(orgB, bookingOfA.id, 1)).rejects.toThrow();
    const rows = await runWithPlatformScope(() =>
      db.uploadGrant.count({ where: { bookingId: bookingOfA.id } }),
    );
    expect(rows).toBe(0);
  });
});

describe("consumo", () => {
  test("sucesso: o primeiro uso passa e grava usedAt", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
    const row = await runWithPlatformScope(() =>
      db.uploadGrant.findFirstOrThrow({ where: { bookingId: booking.id } }),
    );
    expect(row.usedAt).not.toBeNull();
  });

  test("reuso (replay): o segundo uso do mesmo grant é recusado", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(false);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(false);
  });

  test("grants diferentes da mesma reserva são independentes", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 3);
    for (const grant of grants)
      expect(await consume(orgA, booking.id, grant)).toBe(true);
    for (const grant of grants)
      expect(await consume(orgA, booking.id, grant)).toBe(false);
  });

  test("concorrência: 12 consumos simultâneos do mesmo grant, exatamente um passa", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    const results = await Promise.all(
      Array.from({ length: 12 }, () => consume(orgA, booking.id, grants[0]!)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const row = await runWithPlatformScope(() =>
      db.uploadGrant.findFirstOrThrow({ where: { bookingId: booking.id } }),
    );
    expect(row.usedAt).not.toBeNull();
  });

  test("expiração: grant vencido é recusado e não é consumido", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    await runWithPlatformScope(() =>
      db.uploadGrant.updateMany({
        where: { bookingId: booking.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(false);
    const row = await runWithPlatformScope(() =>
      db.uploadGrant.findFirstOrThrow({ where: { bookingId: booking.id } }),
    );
    expect(row.usedAt).toBeNull();
  });

  test("falhas: grant vazio, forjado, truncado, gigante e de outra reserva são recusados", async () => {
    const bookingOne = await newBooking(orgA, "A");
    const bookingTwo = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, bookingOne.id, 1);
    await issue(orgA, bookingTwo.id, 1);

    expect(await consume(orgA, bookingOne.id, "")).toBe(false);
    expect(await consume(orgA, bookingOne.id, "forjado")).toBe(false);
    expect(await consume(orgA, bookingOne.id, grants[0]!.slice(0, -1))).toBe(
      false,
    );
    expect(await consume(orgA, bookingOne.id, "x".repeat(5000))).toBe(false);
    // vinculação à reserva: o grant de uma reserva não vale em outra
    expect(await consume(orgA, bookingTwo.id, grants[0]!)).toBe(false);
    // e continua válido para a reserva certa
    expect(await consume(orgA, bookingOne.id, grants[0]!)).toBe(true);
  });
});

describe("devolução após falha (reenvio seguro)", () => {
  const release = (org: { id: string }, bookingId: string, grant: string) =>
    runWithTenant(org.id, () => releaseBookingUploadGrant(bookingId, grant));

  test("um grant gasto e devolvido pode ser usado de novo, uma única vez", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
    await release(orgA, booking.id, grants[0]!);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(false);
  });

  test("devolver um grant que nunca foi gasto, forjado ou vazio não faz nada", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    await release(orgA, booking.id, grants[0]!);
    await release(orgA, booking.id, "forjado");
    await release(orgA, booking.id, "");
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
  });

  test("a devolução não estende a validade: grant vencido continua inutilizável", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
    await runWithPlatformScope(() =>
      db.uploadGrant.updateMany({
        where: { bookingId: booking.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    await release(orgA, booking.id, grants[0]!);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(false);
  });

  test("outro negócio não consegue devolver (nem reabrir) o grant", async () => {
    const booking = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, booking.id, 1);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(true);
    await release(orgB, booking.id, grants[0]!);
    expect(await consume(orgA, booking.id, grants[0]!)).toBe(false);
  });

  test("devolver na outra reserva não reabre o grant", async () => {
    const one = await newBooking(orgA, "A");
    const two = await newBooking(orgA, "A");
    const { grants } = await issue(orgA, one.id, 1);
    expect(await consume(orgA, one.id, grants[0]!)).toBe(true);
    await release(orgA, two.id, grants[0]!);
    expect(await consume(orgA, one.id, grants[0]!)).toBe(false);
  });
});

describe("isolamento entre tenants", () => {
  test("grant do negócio A não vale no negócio B, nem para a mesma reserva", async () => {
    const bookingOfA = await newBooking(orgA, "A");
    const bookingOfB = await newBooking(orgB, "B");
    const { grants } = await issue(orgA, bookingOfA.id, 1);

    expect(await consume(orgB, bookingOfA.id, grants[0]!)).toBe(false);
    expect(await consume(orgB, bookingOfB.id, grants[0]!)).toBe(false);
    // o grant do A continua intacto e utilizável no A
    expect(await consume(orgA, bookingOfA.id, grants[0]!)).toBe(true);
  });

  test("RLS: o negócio B não enxerga nenhum grant do negócio A", async () => {
    const bookingOfA = await newBooking(orgA, "A");
    await issue(orgA, bookingOfA.id, 2);
    const seenByB = await runWithTenant(orgB.id, () =>
      db.uploadGrant.count({ where: { bookingId: bookingOfA.id } }),
    );
    expect(seenByB).toBe(0);
    const seenByA = await runWithTenant(orgA.id, () =>
      db.uploadGrant.count({ where: { bookingId: bookingOfA.id } }),
    );
    expect(seenByA).toBe(2);
  });
});
