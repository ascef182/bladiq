import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { createBooking } from "@/lib/services/booking-service";
import {
  claimWaitlistSlot,
  findMatchingWaitlistEntries,
  joinWaitlist,
} from "@/lib/services/waitlist-service";
import {
  BLOCKED_CUSTOMER_MESSAGE,
  BlockedCustomerError,
  normalizePhone,
} from "@/lib/services/customer-block";
import { futureMondayAt, futureMondayISO } from "../helpers/future-date";

/**
 * BLQ-SEC-029 — Customer.isBlocked é aplicado no SERVIÇO, em todo caminho que
 * cria reserva ou entra/confirma fila: reserva logada, reserva pública
 * (convidado), entrada na fila, claim da fila e oferta de vaga. A regra vale
 * por usuário, e-mail e telefone, e nunca atravessa tenants.
 */

const org = { id: randomUUID(), slug: `blocked-${randomUUID().slice(0, 8)}` };
const otherOrg = {
  id: randomUUID(),
  slug: `blockedb-${randomUUID().slice(0, 8)}`,
};
let staffId: string;
let serviceId: string;
let blockedUserId: string;
let blockedCustomerId: string;

const BLOCKED_EMAIL = "Bloqueado@Example.com";
const BLOCKED_PHONE = "+55 (11) 91234-5678";

const MONDAY = futureMondayISO();
const at = (hour: number) => futureMondayAt(hour, MONDAY);

function expectBlocked(promise: Promise<unknown>) {
  return expect(promise).rejects.toBeInstanceOf(BlockedCustomerError);
}

async function setBlocked(blocked: boolean) {
  await runWithPlatformScope(() =>
    db.customer.update({
      where: { id: blockedCustomerId },
      data: { isBlocked: blocked },
    }),
  );
}

beforeAll(async () => {
  await prisma.organization.create({
    data: { id: org.id, name: "Blocked Org", slug: org.slug },
  });
  await prisma.organization.create({
    data: { id: otherOrg.id, name: "Blocked Other Org", slug: otherOrg.slug },
  });
  blockedUserId = randomUUID();
  await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: {
        organizationId: org.id,
        name: "Filial",
        addressLine1: "Str 1",
        postalCode: "10115",
        city: "Berlin",
      },
    });
    staffId = (
      await db.staff.create({
        data: {
          organizationId: org.id,
          locationId: location.id,
          displayName: "Ana",
        },
      })
    ).id;
    serviceId = (
      await db.service.create({
        data: {
          organizationId: org.id,
          name: "Corte",
          durationMinutes: 30,
          priceInCents: 3000,
          paymentMode: "ON_SITE",
        },
      })
    ).id;
    await db.staffService.create({
      data: { organizationId: org.id, staffId, serviceId },
    });
    await db.staffWorkingHours.create({
      data: {
        organizationId: org.id,
        staffId,
        weekday: 1,
        startTime: "00:00",
        endTime: "23:59",
      },
    });
    blockedCustomerId = (
      await db.customer.create({
        data: {
          organizationId: org.id,
          name: "Cliente Bloqueado",
          email: BLOCKED_EMAIL,
          phone: BLOCKED_PHONE,
          userId: blockedUserId,
          isBlocked: true,
        },
      })
    ).id;
    // Mesmo e-mail bloqueado em OUTRO negócio: não pode afetar este tenant.
    await db.customer.create({
      data: {
        organizationId: otherOrg.id,
        name: "Mesmo e-mail, outro negócio",
        email: "livre@example.com",
        isBlocked: true,
      },
    });
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    for (const id of [org.id, otherOrg.id]) {
      await db.waitlistEntry.deleteMany({ where: { organizationId: id } });
      await db.booking.deleteMany({ where: { organizationId: id } });
      await db.customer.deleteMany({ where: { organizationId: id } });
    }
    await db.staffWorkingHours.deleteMany({
      where: { organizationId: org.id },
    });
    await db.staffService.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.organization.deleteMany({
    where: { id: { in: [org.id, otherOrg.id] } },
  });
  await prisma.$disconnect();
});

describe("normalizePhone", () => {
  test("mantém só os dígitos", () => {
    expect(normalizePhone("+55 (11) 91234-5678")).toBe("5511912345678");
    expect(normalizePhone(null)).toBe("");
  });
});

describe("reserva (createBooking)", () => {
  test("convidado com o e-mail bloqueado é recusado, sem diferenciar maiúsculas", async () => {
    await expectBlocked(
      runWithTenant(org.id, () =>
        createBooking({
          serviceId,
          staffId,
          startAt: at(9),
          customer: { name: "Outro nome", email: "bloqueado@example.COM" },
        }),
      ),
    );
  });

  test("convidado com o telefone bloqueado é recusado, mesmo escrito de outro jeito", async () => {
    await expectBlocked(
      runWithTenant(org.id, () =>
        createBooking({
          serviceId,
          staffId,
          startAt: at(9),
          customer: {
            name: "Outro nome",
            email: "novo@example.com",
            phone: "5511912345678",
          },
        }),
      ),
    );
  });

  test("recusa antes de escrever: não cria Customer nem reserva para o contato bloqueado", async () => {
    const before = await runWithPlatformScope(() =>
      db.customer.count({ where: { organizationId: org.id } }),
    );
    await expectBlocked(
      runWithTenant(org.id, () =>
        createBooking({
          serviceId,
          staffId,
          startAt: at(9),
          customer: {
            name: "Sem conta",
            email: "bloqueado@example.com",
            phone: "+55 11 99999-0000",
          },
        }),
      ),
    );
    const customers = await runWithPlatformScope(() =>
      db.customer.count({ where: { organizationId: org.id } }),
    );
    const bookings = await runWithPlatformScope(() =>
      db.booking.count({ where: { organizationId: org.id } }),
    );
    expect(customers).toBe(before);
    expect(bookings).toBe(0);
  });

  test("usuário logado bloqueado (por userId) é recusado", async () => {
    await expectBlocked(
      runWithTenant(org.id, () =>
        createBooking({
          serviceId,
          staffId,
          startAt: at(9),
          customerUser: {
            id: blockedUserId,
            name: "Cliente Bloqueado",
            email: "outro-email@example.com",
            emailVerified: true,
          },
        }),
      ),
    );
  });

  test("usuário logado com outra conta mas o e-mail bloqueado do negócio é recusado", async () => {
    await expectBlocked(
      runWithTenant(org.id, () =>
        createBooking({
          serviceId,
          staffId,
          startAt: at(9),
          customerUser: {
            id: randomUUID(),
            name: "Conta nova",
            email: BLOCKED_EMAIL,
            emailVerified: true,
          },
        }),
      ),
    );
  });

  test("a mensagem não revela que o contato está na lista de bloqueio", () => {
    expect(BLOCKED_CUSTOMER_MESSAGE).not.toMatch(/bloquead/i);
  });

  test("bloqueio de outro negócio não atinge este tenant", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId,
        staffId,
        startAt: at(10),
        customer: { name: "Livre aqui", email: "livre@example.com" },
      }),
    );
    expect(booking.status).toBe("CONFIRMED");
  });

  test("reserva criada pelo próprio staff (DASHBOARD) continua permitida", async () => {
    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId,
        staffId,
        startAt: at(11),
        source: "DASHBOARD",
        customer: { name: "Cliente Bloqueado", email: BLOCKED_EMAIL },
      }),
    );
    expect(booking.source).toBe("DASHBOARD");
  });
});

describe("fila de espera", () => {
  test("convidado bloqueado não entra na fila e nada é gravado", async () => {
    await expectBlocked(
      runWithTenant(org.id, () =>
        joinWaitlist({
          serviceId,
          staffId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          customer: { name: "Bloqueado", email: BLOCKED_EMAIL },
        }),
      ),
    );
    const entries = await runWithPlatformScope(() =>
      db.waitlistEntry.count({ where: { organizationId: org.id } }),
    );
    expect(entries).toBe(0);
  });

  test("usuário logado bloqueado não entra na fila", async () => {
    await expectBlocked(
      runWithTenant(org.id, () =>
        joinWaitlist({
          serviceId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          customerUser: {
            id: blockedUserId,
            name: "Cliente Bloqueado",
            email: "x@example.com",
            emailVerified: true,
          },
        }),
      ),
    );
  });

  test("bloqueio direto da linha do cliente na fila corta a oferta de vaga", async () => {
    await setBlocked(false);
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          staffId,
          customerId: blockedCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
        },
      }),
    );
    const slot = { serviceId, staffId, startAt: at(14), endAt: at(15) };
    const before = await runWithTenant(org.id, () =>
      findMatchingWaitlistEntries(slot),
    );
    expect(before.map((e) => e.id)).toContain(entry.id);

    await setBlocked(true);
    const after = await runWithTenant(org.id, () =>
      findMatchingWaitlistEntries(slot),
    );
    expect(after.map((e) => e.id)).not.toContain(entry.id);
  });

  test("contato bloqueado que tem outra linha de cliente (convidado + conta) também não recebe oferta", async () => {
    // Com a conta desbloqueada, o convidado com o mesmo e-mail vira uma
    // SEGUNDA linha de Customer (findOrCreateGuestCustomer só reaproveita
    // linhas sem userId). Bloquear a conta depois não pode deixar essa
    // segunda linha receber oferta de vaga.
    await setBlocked(false);
    const entry = await runWithTenant(org.id, () =>
      joinWaitlist({
        serviceId,
        staffId,
        desiredFrom: at(8),
        desiredUntil: at(18),
        customer: { name: "Cliente Bloqueado", email: BLOCKED_EMAIL },
      }),
    );
    const slot = { serviceId, staffId, startAt: at(14), endAt: at(15) };
    const before = await runWithTenant(org.id, () =>
      findMatchingWaitlistEntries(slot),
    );
    expect(before.map((e) => e.id)).toContain(entry.id);

    await setBlocked(true);
    const after = await runWithTenant(org.id, () =>
      findMatchingWaitlistEntries(slot),
    );
    expect(after.map((e) => e.id)).not.toContain(entry.id);
  });

  test("claim de vaga já notificada é recusado e não consome a entrada", async () => {
    await setBlocked(false);
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          staffId,
          customerId: blockedCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          status: "NOTIFIED",
          notifiedAt: new Date(),
          notifyExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          offeredStaffId: staffId,
          offeredStartAt: at(16),
        },
      }),
    );
    await setBlocked(true);

    await expectBlocked(
      runWithTenant(org.id, () =>
        claimWaitlistSlot(entry.id, blockedCustomerId, {
          customerUser: {
            id: blockedUserId,
            name: "Cliente Bloqueado",
            email: BLOCKED_EMAIL,
            emailVerified: true,
          },
        }),
      ),
    );
    const afterClaim = await runWithPlatformScope(() =>
      db.waitlistEntry.findUnique({ where: { id: entry.id } }),
    );
    expect(afterClaim?.status).toBe("NOTIFIED");
    expect(afterClaim?.claimedBookingId).toBeNull();
  });
});

describe("desbloqueio", () => {
  test("ao desbloquear, reserva, fila e claim voltam a funcionar", async () => {
    await setBlocked(false);

    const booking = await runWithTenant(org.id, () =>
      createBooking({
        serviceId,
        staffId,
        startAt: at(12),
        customer: { name: "Cliente Bloqueado", email: BLOCKED_EMAIL },
      }),
    );
    expect(booking.status).toBe("CONFIRMED");

    const waiting = await runWithTenant(org.id, () =>
      joinWaitlist({
        serviceId,
        staffId,
        desiredFrom: at(8),
        desiredUntil: at(18),
        customer: { name: "Cliente Bloqueado", phone: BLOCKED_PHONE },
      }),
    );
    expect(waiting.status).toBe("ACTIVE");

    const claimable = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId,
          staffId,
          customerId: blockedCustomerId,
          desiredFrom: at(8),
          desiredUntil: at(18),
          status: "NOTIFIED",
          notifiedAt: new Date(),
          notifyExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          offeredStaffId: staffId,
          offeredStartAt: at(17),
        },
      }),
    );
    const claimed = await runWithTenant(org.id, () =>
      claimWaitlistSlot(claimable.id, blockedCustomerId, {
        customerUser: {
          id: blockedUserId,
          name: "Cliente Bloqueado",
          email: BLOCKED_EMAIL,
          emailVerified: true,
        },
      }),
    );
    expect(claimed.source).toBe("WAITLIST");
  });
});
