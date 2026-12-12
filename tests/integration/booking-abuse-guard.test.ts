import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

/**
 * BLQ-SEC-031 — proteção da reserva pública de convidado contra abuso, contra
 * Postgres real (RLS, contagens e FKs rodam de verdade). Só o limitador de taxa
 * (Redis) e a fila de e-mails são simulados, com a mesma semântica de contagem.
 */

const state = vi.hoisted(() => ({
  ip: "203.0.113.9",
  counters: new Map<string, number>(),
  rateThrows: false,
  enqueued: [] as string[],
}));

vi.mock("@/lib/rate-limit", () => ({
  getClientIp: async () => state.ip,
  checkRateLimit: async (key: string, options: { max: number }) => {
    if (state.rateThrows) throw new Error("redis indisponível");
    const count = (state.counters.get(key) ?? 0) + 1;
    state.counters.set(key, count);
    return {
      allowed: count <= options.max,
      remaining: Math.max(0, options.max - count),
    };
  },
}));
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  enqueueBookingNotification: async (job: { bookingId: string }) => {
    state.enqueued.push(job.bookingId);
  },
  enqueueBookingReminder: async () => undefined,
  enqueueWaitlistNotification: async () => undefined,
}));

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { cancelBooking, createBooking } from "@/lib/services/booking-service";
import { joinWaitlist } from "@/lib/services/waitlist-service";
import {
  BOOKING_ABUSE_LIMITS,
  BookingLimitError,
  assertBookingCapacity,
  assertPublicCreateAllowed,
  canEmailGuest,
} from "@/lib/services/booking-abuse-guard";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";

const orgA = { id: randomUUID(), slug: `abuse-a-${randomUUID().slice(0, 8)}` };
const orgB = { id: randomUUID(), slug: `abuse-b-${randomUUID().slice(0, 8)}` };
type Seed = {
  locationId: string;
  staffId: string;
  serviceId: string;
  prepaidServiceId: string;
  extraServiceIds: string[];
};
const seeds = {} as Record<"A" | "B", Seed>;

const MONDAY = futureMondayISO();
let slotCounter = 0;
function nextSlot(): Date {
  const n = slotCounter++;
  const monday = new Date(`${MONDAY}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() + 7 * Math.floor(n / 10));
  return futureMondayAt(8 + (n % 10), monday.toISOString().slice(0, 10));
}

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
  const make = (name: string, paymentMode: "ON_SITE" | "FULL_PREPAYMENT") =>
    db.service.create({
      data: {
        organizationId: org.id,
        name,
        durationMinutes: 30,
        priceInCents: 3000,
        paymentMode,
      },
    });
  const service = await make("Corte", "ON_SITE");
  const prepaid = await make("Corte premium", "FULL_PREPAYMENT");
  const extras = [
    await make("Barba", "ON_SITE"),
    await make("Sobrancelha", "ON_SITE"),
    await make("Hidratação", "ON_SITE"),
  ];
  for (const s of [service, prepaid, ...extras]) {
    await db.staffService.create({
      data: { organizationId: org.id, staffId: staff.id, serviceId: s.id },
    });
  }
  await db.staffWorkingHours.create({
    data: {
      organizationId: org.id,
      staffId: staff.id,
      weekday: 1,
      startTime: "00:00",
      endTime: "23:59",
    },
  });
  seeds[key] = {
    locationId: location.id,
    staffId: staff.id,
    serviceId: service.id,
    prepaidServiceId: prepaid.id,
    extraServiceIds: extras.map((s) => s.id),
  };
}

const contact = () => ({
  name: "Convidado",
  email: `c-${randomUUID().slice(0, 8)}@example.com`,
});
const book = (
  org: { id: string },
  key: "A" | "B",
  customer: { name: string; email: string; phone?: string },
  extra: { serviceId?: string; source?: "DASHBOARD" } = {},
) =>
  runWithTenant(org.id, () =>
    createBooking({
      serviceId: extra.serviceId ?? seeds[key].serviceId,
      staffId: seeds[key].staffId,
      startAt: nextSlot(),
      customer,
      ...(extra.source ? { source: extra.source } : {}),
    }),
  );
const expectLimited = (promise: Promise<unknown>) =>
  expect(promise).rejects.toBeInstanceOf(BookingLimitError);

beforeAll(async () => {
  await prisma.organization.create({
    data: { id: orgA.id, name: "Abuse A", slug: orgA.slug },
  });
  await prisma.organization.create({
    data: { id: orgB.id, name: "Abuse B", slug: orgB.slug },
  });
  await runWithPlatformScope(async () => {
    await seed(orgA, "A");
    await seed(orgB, "B");
  });
});

beforeEach(() => {
  state.ip = "203.0.113.9";
  state.counters = new Map();
  state.rateThrows = false;
  state.enqueued = [];
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    for (const id of [orgA.id, orgB.id]) {
      await db.waitlistEntry.deleteMany({ where: { organizationId: id } });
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

describe("taxa de criação (assertPublicCreateAllowed)", () => {
  const attempt = (org: { id: string }, limits = BOOKING_ABUSE_LIMITS) =>
    runWithTenant(org.id, () => assertPublicCreateAllowed(limits));

  test("o 8º pedido por hora passa e o 9º é recusado", async () => {
    for (let i = 0; i < BOOKING_ABUSE_LIMITS.createPerIpPerHour; i++)
      await attempt(orgA);
    await expectLimited(attempt(orgA));
  });

  test("o teto diário vale mesmo com a janela da hora livre (escalada para quem insiste)", async () => {
    const limits = {
      ...BOOKING_ABUSE_LIMITS,
      createPerIpPerHour: 100,
      createPerIpPerDay: 3,
    };
    for (let i = 0; i < 3; i++) await attempt(orgA, limits);
    await expectLimited(attempt(orgA, limits));
  });

  test("IPv6 do mesmo /64 divide o mesmo limite; trocar o endereço não ganha limite novo", async () => {
    const limits = { ...BOOKING_ABUSE_LIMITS, createPerIpPerHour: 2 };
    state.ip = "2001:db8:aaaa:bbbb::1";
    await attempt(orgA, limits);
    state.ip = "2001:db8:aaaa:bbbb:ffff::2";
    await attempt(orgA, limits);
    state.ip = "2001:db8:aaaa:bbbb:1:2:3:4";
    await expectLimited(attempt(orgA, limits));
    state.ip = "2001:db8:aaaa:cccc::1";
    await attempt(orgA, limits);
  });

  test("o limite é por negócio: o mesmo IP no outro negócio tem balde próprio", async () => {
    const limits = { ...BOOKING_ABUSE_LIMITS, createPerIpPerHour: 1 };
    await attempt(orgA, limits);
    await expectLimited(attempt(orgA, limits));
    await attempt(orgB, limits);
  });

  test("IP desconhecido não cai num balde global; vale só o teto do negócio", async () => {
    state.ip = "unknown";
    const limits = {
      ...BOOKING_ABUSE_LIMITS,
      createPerIpPerHour: 1,
      createPerOrgPerHour: 3,
    };
    for (let i = 0; i < 3; i++) await attempt(orgA, limits);
    await expectLimited(attempt(orgA, limits));
  });

  test("teto do negócio contém uma rede de IPs diferentes", async () => {
    const limits = { ...BOOKING_ABUSE_LIMITS, createPerOrgPerHour: 3 };
    for (let i = 0; i < 3; i++) {
      state.ip = `198.51.100.${i + 1}`;
      await attempt(orgA, limits);
    }
    state.ip = "198.51.100.200";
    await expectLimited(attempt(orgA, limits));
  });
});

describe("reservas em aberto por contato", () => {
  test("a 4ª reserva futura do mesmo e-mail é recusada, antes de criar qualquer coisa", async () => {
    const who = contact();
    for (let i = 0; i < 3; i++) await book(orgA, "A", who);
    const before = await runWithPlatformScope(() =>
      db.booking.count({ where: { organizationId: orgA.id } }),
    );
    await expectLimited(book(orgA, "A", who));
    const after = await runWithPlatformScope(() =>
      db.booking.count({ where: { organizationId: orgA.id } }),
    );
    expect(after).toBe(before);
  });

  test("o mesmo e-mail em outra caixa (maiúsculas) e o mesmo telefone contam como o mesmo contato", async () => {
    const email = `mix-${randomUUID().slice(0, 6)}@example.com`;
    await book(orgA, "A", { name: "A", email, phone: "+55 11 90000-1111" });
    await book(orgA, "A", { name: "A", email: email.toUpperCase() });
    await book(orgA, "A", {
      name: "B",
      email: `outro-${randomUUID().slice(0, 6)}@example.com`,
      phone: "+55 11 90000-1111",
    });
    await expectLimited(
      book(orgA, "A", { name: "A", email, phone: "+55 11 90000-1111" }),
    );
  });

  test("cancelar libera o limite", async () => {
    const who = contact();
    const bookings = [
      await book(orgA, "A", who),
      await book(orgA, "A", who),
      await book(orgA, "A", who),
    ];
    await expectLimited(book(orgA, "A", who));
    await runWithTenant(orgA.id, () => cancelBooking(bookings[0]!.id));
    await book(orgA, "A", who);
  });

  test("reservas passadas não contam", async () => {
    const who = contact();
    const customer = await runWithTenant(orgA.id, () =>
      db.customer.create({
        data: { organizationId: orgA.id, name: who.name, email: who.email },
      }),
    );
    for (let i = 0; i < 3; i++) {
      const startAt = new Date(Date.now() - (i + 2) * 24 * 60 * 60 * 1000);
      await runWithPlatformScope(() =>
        db.booking.create({
          data: {
            organizationId: orgA.id,
            locationId: seeds.A.locationId,
            staffId: seeds.A.staffId,
            serviceId: seeds.A.serviceId,
            customerId: customer.id,
            startAt,
            endAt: new Date(startAt.getTime() + 30 * 60_000),
            status: "COMPLETED",
            priceInCents: 3000,
          },
        }),
      );
    }
    const allowed = await book(orgA, "A", who);
    expect(allowed.status).toBe("CONFIRMED");
  });

  test("outro contato e outro negócio não são afetados", async () => {
    const who = contact();
    for (let i = 0; i < 3; i++) await book(orgA, "A", who);
    const otherContact = await book(orgA, "A", contact());
    const otherBusiness = await book(orgB, "B", who);
    expect([otherContact.status, otherBusiness.status]).toEqual([
      "CONFIRMED",
      "CONFIRMED",
    ]);
  });

  test("reserva criada pelo próprio staff (DASHBOARD) não é limitada", async () => {
    const who = contact();
    for (let i = 0; i < 3; i++) await book(orgA, "A", who);
    const byStaff = await book(orgA, "A", who, { source: "DASHBOARD" });
    expect(byStaff.source).toBe("DASHBOARD");
  });
});

describe("reservas aguardando pagamento", () => {
  test("por contato: a 3ª reserva com pagamento pendente é recusada", async () => {
    const who = contact();
    const prepaid = { serviceId: seeds.A.prepaidServiceId };
    await book(orgA, "A", who, prepaid);
    await book(orgA, "A", who, prepaid);
    await expectLimited(book(orgA, "A", who, prepaid));
  });

  test("por negócio: com o teto atingido, nenhum contato novo segura horário", async () => {
    const before = await runWithTenant(orgB.id, () =>
      db.booking.count({ where: { status: "PENDING_PAYMENT" } }),
    );
    await book(orgB, "B", contact(), { serviceId: seeds.B.prepaidServiceId });
    const limits = {
      ...BOOKING_ABUSE_LIMITS,
      pendingPaymentPerOrg: before + 1,
    };
    await expect(
      runWithTenant(orgB.id, () =>
        assertBookingCapacity({ email: contact().email }, limits),
      ),
    ).rejects.toBeInstanceOf(BookingLimitError);
    await runWithTenant(orgB.id, () =>
      assertBookingCapacity(
        { email: contact().email },
        { ...limits, pendingPaymentPerOrg: before + 2 },
      ),
    );
  });
});

describe("fila de espera sem duplicidade", () => {
  const join = (
    key: "A" | "B",
    customer: { name: string; email: string; phone?: string },
    options: {
      serviceId?: string;
      staffId?: string;
      from?: Date;
      until?: Date;
    } = {},
  ) =>
    runWithTenant((key === "A" ? orgA : orgB).id, () =>
      joinWaitlist({
        serviceId: options.serviceId ?? seeds[key].serviceId,
        ...(options.staffId ? { staffId: options.staffId } : {}),
        desiredFrom:
          options.from ?? new Date(Date.now() + 2 * 24 * 60 * 60_000),
        desiredUntil:
          options.until ?? new Date(Date.now() + 3 * 24 * 60 * 60_000),
        customer,
      }),
    );

  test("entrar de novo na mesma fila devolve a mesma entrada e só atualiza a janela", async () => {
    const who = contact();
    const first = await join("A", who);
    const until = new Date(Date.now() + 5 * 24 * 60 * 60_000);
    const second = await join("A", who, { until });
    expect(second.id).toBe(first.id);
    expect(second.desiredUntil.getTime()).toBe(until.getTime());
    const total = await runWithTenant(orgA.id, () =>
      db.waitlistEntry.count({ where: { customerId: first.customerId } }),
    );
    expect(total).toBe(1);
  });

  test("qualquer profissional e profissional específico são filas diferentes", async () => {
    const who = contact();
    const anyStaff = await join("A", who);
    const specific = await join("A", who, { staffId: seeds.A.staffId });
    expect(specific.id).not.toBe(anyStaff.id);
  });

  test("entrada já notificada não é alterada por um novo pedido", async () => {
    const who = contact();
    const entry = await join("A", who);
    await runWithTenant(orgA.id, () =>
      db.waitlistEntry.update({
        where: { id: entry.id },
        data: {
          status: "NOTIFIED",
          notifiedAt: new Date(),
          notifyExpiresAt: new Date(Date.now() + 3_600_000),
          offeredStaffId: seeds.A.staffId,
          offeredStartAt: nextSlot(),
        },
      }),
    );
    const again = await join("A", who, {
      until: new Date(Date.now() + 9 * 24 * 60 * 60_000),
    });
    expect(again.id).toBe(entry.id);
    expect(again.status).toBe("NOTIFIED");
    expect(again.desiredUntil.getTime()).toBe(entry.desiredUntil.getTime());
  });

  test("teto de 3 filas ativas por contato; rejoin de uma existente não conta como nova", async () => {
    const who = contact();
    const [s1, s2, s3] = seeds.A.extraServiceIds as [string, string, string];
    await join("A", who, { serviceId: s1 });
    await join("A", who, { serviceId: s2 });
    await join("A", who, { serviceId: s3 });
    await expect(
      join("A", who, { serviceId: seeds.A.serviceId }),
    ).rejects.toBeInstanceOf(BookingLimitError);
    const rejoin = await join("A", who, { serviceId: s1 });
    expect(rejoin.serviceId).toBe(s1);
  });
});

describe("e-mails a convidados (terceiros)", () => {
  test("3 e-mails por hora por destinatário; o 4º é contido; outro destinatário não é afetado", async () => {
    const who = contact();
    const results = [];
    for (let i = 0; i < 4; i++)
      results.push(
        await runWithTenant(orgA.id, () => canEmailGuest(who.email)),
      );
    expect(results).toEqual([true, true, true, false]);
    expect(
      await runWithTenant(orgA.id, () => canEmailGuest(contact().email)),
    ).toBe(true);
  });

  test("o destinatário é o mesmo independentemente de maiúsculas", async () => {
    const email = `case-${randomUUID().slice(0, 6)}@example.com`;
    for (let i = 0; i < 3; i++)
      await runWithTenant(orgA.id, () => canEmailGuest(email));
    expect(
      await runWithTenant(orgA.id, () => canEmailGuest(email.toUpperCase())),
    ).toBe(false);
  });

  test("o teto diário vale entre negócios diferentes", async () => {
    const email = `multi-${randomUUID().slice(0, 6)}@example.com`;
    const limits = {
      ...BOOKING_ABUSE_LIMITS,
      guestEmailsPerRecipientPerHour: 100,
      guestEmailsPerRecipientPerDay: 2,
    };
    await runWithTenant(orgA.id, () => canEmailGuest(email, limits));
    await runWithTenant(orgB.id, () => canEmailGuest(email, limits));
    expect(
      await runWithTenant(orgA.id, () => canEmailGuest(email, limits)),
    ).toBe(false);
  });

  test("sem e-mail não há envio; limitador indisponível não impede o envio", async () => {
    expect(await runWithTenant(orgA.id, () => canEmailGuest(undefined))).toBe(
      false,
    );
    state.rateThrows = true;
    expect(
      await runWithTenant(orgA.id, () => canEmailGuest(contact().email)),
    ).toBe(true);
  });

  test("reserva de convidado dentro do limite dispara o e-mail; acima do limite a reserva vale e o e-mail não sai", async () => {
    const who = contact();
    const first = await book(orgA, "A", who);
    expect(state.enqueued).toEqual([first.id]);

    for (const key of [...state.counters.keys()]) state.counters.set(key, 99);
    const second = await book(orgA, "A", who);
    expect(second.status).toBe("CONFIRMED");
    expect(state.enqueued).toEqual([first.id]);
  });

  test("cliente com conta não passa pelo limite de e-mail a terceiros", async () => {
    const userId = randomUUID();
    const email = `u-${userId.slice(0, 6)}@example.com`;
    await prisma.user.create({
      data: { id: userId, name: "Com Conta", email, emailVerified: true },
    });
    // Limite de e-mail esgotado para qualquer destinatário: conta verificada ignora.
    state.rateThrows = false;
    const created = await runWithTenant(orgA.id, () =>
      createBooking({
        serviceId: seeds.A.serviceId,
        staffId: seeds.A.staffId,
        startAt: nextSlot(),
        customerUser: {
          id: userId,
          name: "Com Conta",
          email,
          emailVerified: true,
        },
      }),
    );
    expect(state.enqueued).toContain(created.id);
    expect(
      [...state.counters.keys()].some((key) => key.startsWith("guest-email:")),
    ).toBe(false);
    await runWithPlatformScope(() =>
      db.booking.deleteMany({ where: { id: created.id } }),
    );
    await runWithPlatformScope(() =>
      db.customer.deleteMany({ where: { userId } }),
    );
    await prisma.user.delete({ where: { id: userId } });
  });
});
