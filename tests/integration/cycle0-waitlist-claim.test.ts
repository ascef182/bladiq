import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

/** Link da fila de espera para quem não tem conta: sem sessão, a prova é o token. */

const mocks = vi.hoisted(() => ({
  host: "",
  getSession: vi.fn(async () => null),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  enqueueBookingNotification: vi.fn(async () => undefined),
  enqueueBookingReminder: vi.fn(async () => undefined),
}));

import { prisma } from "@/lib/prisma";
import { enqueueBookingNotification } from "@/lib/notifications";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { claimWaitlistSlotGuest } from "@/app/_actions/claim-waitlist-slot-guest";
import { claimWaitlistSlot } from "@/lib/services/waitlist-service";
import { getGuestWaitlistOffer } from "@/lib/services/waitlist-offer-service";
import { createWaitlistClaimToken } from "@/lib/waitlist-claim-token";
import { tenantTimeToUtc } from "@/lib/dates";
import { futureMondayISO } from "../helpers/future-date";

process.env.BETTER_AUTH_SECRET ||= "secret-de-teste";
// Os hosts abaixo são "<slug>.lvh.me": não depende da porta do .env local.
process.env.NEXT_PUBLIC_ROOT_DOMAIN = "lvh.me";

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `c0wl-${suffix}` };
const other = { id: randomUUID(), slug: `c0wo-${suffix}` };
let base: { serviceId: string; staffId: string; customerId: string };
let hour = 9;

beforeAll(async () => {
  await prisma.organization.create({
    data: {
      id: org.id,
      slug: org.slug,
      name: "Fila Org",
      timezone: "America/Sao_Paulo",
    },
  });
  await prisma.organization.create({
    data: { id: other.id, slug: other.slug, name: "Outra" },
  });
  base = await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: {
        organizationId: org.id,
        name: "F",
        addressLine1: "Rua 1",
        postalCode: "00000",
        city: "SP",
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
        priceInCents: 6000,
        paymentMode: "ON_SITE",
      },
    });
    await db.staffService.create({
      data: {
        organizationId: org.id,
        staffId: staff.id,
        serviceId: service.id,
      },
    });
    for (let weekday = 0; weekday < 7; weekday += 1) {
      await db.staffWorkingHours.create({
        data: {
          organizationId: org.id,
          staffId: staff.id,
          weekday,
          startTime: "08:00",
          endTime: "20:00",
        },
      });
    }
    const customer = await db.customer.create({
      data: {
        organizationId: org.id,
        name: "Convidada Teste",
        email: `guest-${suffix}@example.com`,
      },
    });
    return {
      serviceId: service.id,
      staffId: staff.id,
      customerId: customer.id,
    };
  });
});

afterAll(async () => {
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: org.id } });
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.waitlistEntry.deleteMany({ where: { organizationId: org.id } });
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.customer.deleteMany({ where: { organizationId: org.id } });
    await db.staffWorkingHours.deleteMany({
      where: { organizationId: org.id },
    });
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.organization.deleteMany({
    where: { id: { in: [org.id, other.id] } },
  });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.lvh.me`;
});
afterEach(() => vi.clearAllMocks());

async function offer(overrides: { notifyExpiresAt?: Date } = {}) {
  hour += 1;
  const startAt = tenantTimeToUtc(
    futureMondayISO(),
    `${hour}:00`,
    "America/Sao_Paulo",
  );
  const notifyExpiresAt =
    overrides.notifyExpiresAt ?? new Date(Date.now() + 3_600_000);
  const entry = await runWithPlatformScope(() =>
    db.waitlistEntry.create({
      data: {
        organizationId: org.id,
        serviceId: base.serviceId,
        customerId: base.customerId,
        desiredFrom: startAt,
        desiredUntil: new Date(startAt.getTime() + 3_600_000),
        status: "NOTIFIED",
        notifiedAt: new Date(),
        notifyExpiresAt,
        offeredStaffId: base.staffId,
        offeredStartAt: startAt,
      },
    }),
  );
  const expiresAt = notifyExpiresAt.getTime();
  return {
    waitlistEntryId: entry.id,
    expiresAt,
    token: createWaitlistClaimToken(entry.id, expiresAt),
    startAt,
  };
}

type Link = { waitlistEntryId: string; expiresAt: number; token: string };

const lookup = (link: Link, organizationId = org.id) =>
  runWithTenant(organizationId, () => getGuestWaitlistOffer(link));
const status = async (id: string) =>
  (
    await runWithPlatformScope(() =>
      db.waitlistEntry.findUniqueOrThrow({ where: { id } }),
    )
  ).status;

describe("consultar a oferta (abrir o link)", () => {
  test("link válido mostra a oferta sem reservar e sem dados pessoais", async () => {
    const link = await offer();
    const view = await lookup(link);
    expect(view).toMatchObject({
      serviceName: "Corte",
      timezone: "America/Sao_Paulo",
      requiresPayment: false,
    });
    expect(view?.startAt.getTime()).toBe(link.startAt.getTime());
    expect(JSON.stringify(view)).not.toContain("guest-");
    expect(await status(link.waitlistEntryId)).toBe("NOTIFIED");
  });

  test("token adulterado, validade adulterada e id trocado são recusados", async () => {
    const link = await offer();
    const second = await offer();
    expect(await lookup({ ...link, token: "0".repeat(64) })).toBeNull();
    expect(
      await lookup({ ...link, expiresAt: link.expiresAt + 60_000 }),
    ).toBeNull();
    expect(
      await lookup({ ...link, waitlistEntryId: second.waitlistEntryId }),
    ).toBeNull();
  });

  test("link vencido é recusado", async () => {
    expect(
      await lookup(
        await offer({ notifyExpiresAt: new Date(Date.now() - 1000) }),
      ),
    ).toBeNull();
  });

  test("link de uma oferta anterior não vale para a oferta nova", async () => {
    const link = await offer();
    await runWithPlatformScope(() =>
      db.waitlistEntry.update({
        where: { id: link.waitlistEntryId },
        data: { notifyExpiresAt: new Date(link.expiresAt + 3_600_000) },
      }),
    );
    expect(await lookup(link)).toBeNull();
  });

  test("o link não funciona em outro estabelecimento", async () => {
    expect(await lookup(await offer(), other.id)).toBeNull();
  });
});

describe("reivindicar sem autenticação", () => {
  const claim = ({ waitlistEntryId, expiresAt, token }: Link) =>
    claimWaitlistSlotGuest({ waitlistEntryId, expiresAt, token });

  test("link válido cria a reserva sem sessão, uma única vez", async () => {
    const link = await offer();
    const first = await claim(link);
    expect(first?.data?.booking.status).toBe("CONFIRMED");
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(await status(link.waitlistEntryId)).toBe("CLAIMED");
    expect((await claim(link))?.serverError).toBeDefined();
    expect(await lookup(link)).toBeNull();
  });

  test("token inválido e vencido não criam reserva", async () => {
    const link = await offer();
    expect(
      (await claim({ ...link, token: "invalido" }))?.serverError,
    ).toBeDefined();
    const expired = await offer({
      notifyExpiresAt: new Date(Date.now() - 1000),
    });
    expect((await claim(expired))?.serverError).toBeDefined();
    expect(await status(link.waitlistEntryId)).toBe("NOTIFIED");
    expect(await status(expired.waitlistEntryId)).toBe("NOTIFIED");
  });

  test("no host de outro estabelecimento é recusado", async () => {
    const link = await offer();
    mocks.host = `${other.slug}.lvh.me`;
    expect((await claim(link))?.serverError).toBeDefined();
    expect(await status(link.waitlistEntryId)).toBe("NOTIFIED");
  });
});

describe("oferta trocada no meio da reivindicação", () => {
  test("o prazo da oferta é conferido dentro da transação", async () => {
    const link = await offer();

    await expect(
      runWithTenant(org.id, () =>
        claimWaitlistSlot(
          link.waitlistEntryId,
          base.customerId,
          { customer: { name: "Convidada Teste" } },
          link.expiresAt - 1000,
        ),
      ),
    ).rejects.toThrow(/não está mais disponível/);
    expect(await status(link.waitlistEntryId)).toBe("NOTIFIED");
  });
});

describe("pagamento vencido no horário escolhido", () => {
  // Agenda limpa e horários dentro do expediente (08h às 20h).
  beforeAll(async () => {
    await runWithPlatformScope(() =>
      db.booking.deleteMany({ where: { organizationId: org.id } }),
    );
    hour = 9;
  });

  const holdAt = (startAt: Date, expiresAt: Date) =>
    runWithPlatformScope(async () => {
      const staff = await db.staff.findUniqueOrThrow({ where: { id: base.staffId } });
      return db.booking.create({
        data: {
          organizationId: org.id,
          locationId: staff.locationId,
          staffId: base.staffId,
          serviceId: base.serviceId,
          customerId: base.customerId,
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          status: "PENDING_PAYMENT",
          priceInCents: 6000,
          paymentMode: "DEPOSIT",
          paymentStatus: "PENDING",
          expiresAt,
        },
      });
    });

  test("é liberado na hora da reserva, mesmo sem o worker", async () => {
    const link = await offer();
    const stale = await holdAt(link.startAt, new Date(Date.now() - 60_000));

    const result = await claimWaitlistSlotGuest({
      waitlistEntryId: link.waitlistEntryId,
      expiresAt: link.expiresAt,
      token: link.token,
    });

    expect(result?.serverError).toBeUndefined();
    expect(result?.data?.booking.status).toBe("CONFIRMED");
    const after = await runWithPlatformScope(() =>
      db.booking.findUniqueOrThrow({ where: { id: stale.id } }),
    );
    expect(after.status).toBe("CANCELLED");
    expect(enqueueBookingNotification).toHaveBeenCalledWith({
      bookingId: stale.id,
      type: "expired",
    });
  });

  test("hold ainda dentro do prazo continua segurando o horário", async () => {
    const link = await offer();
    const fresh = await holdAt(link.startAt, new Date(Date.now() + 600_000));

    const result = await claimWaitlistSlotGuest({
      waitlistEntryId: link.waitlistEntryId,
      expiresAt: link.expiresAt,
      token: link.token,
    });

    expect(result?.serverError).toBeDefined();
    const after = await runWithPlatformScope(() =>
      db.booking.findUniqueOrThrow({ where: { id: fresh.id } }),
    );
    expect(after.status).toBe("PENDING_PAYMENT");
  });
});
