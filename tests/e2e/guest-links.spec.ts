import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { createWaitlistClaimToken } from "@/lib/waitlist-claim-token";
import { bookingStatusPath } from "@/lib/booking-access-token";
import { assertSafeToSeed } from "./global-setup";

/**
 * Links que chegam a quem não tem conta (vaga da fila e status da reserva),
 * no navegador real e com um negócio fora do fuso do Brasil. Existe porque
 * reservar pela fila criava a reserva e mostrava "vaga indisponível": a
 * revalidação desmontava o botão antes do redirecionamento.
 */
const suffix = randomUUID().slice(0, 6);
const org = { id: randomUUID(), slug: `c0-${suffix}` };
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
// 06:00 UTC = 15:00 em Tóquio.
const start = new Date(Date.now() + 5 * 86_400_000);
start.setUTCHours(6, 0, 0, 0);

test.describe.configure({ mode: "serial" });
test.use({ locale: "pt-BR" });

let entryId: string;
let heldId: string;
const expires = Date.now() + 3_600_000;

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({
    data: {
      id: org.id,
      name: "Barbearia Toquio",
      slug: org.slug,
      timezone: "Asia/Tokyo",
      defaultLocale: "pt",
    },
  });
  const location = await prisma.location.create({
    data: {
      organizationId: org.id,
      name: "Filial",
      addressLine1: "Rua 1",
      postalCode: "01310-100",
      city: "Tokyo",
    },
  });
  const staff = await prisma.staff.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      displayName: "Ana",
    },
  });
  const service = await prisma.service.create({
    data: {
      organizationId: org.id,
      name: "Corte",
      durationMinutes: 30,
      priceInCents: 5000,
    },
  });
  await prisma.staffWorkingHours.createMany({
    data: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      organizationId: org.id,
      staffId: staff.id,
      weekday,
      startTime: "00:00",
      endTime: "23:59",
    })),
  });
  await prisma.staffService.create({
    data: { organizationId: org.id, staffId: staff.id, serviceId: service.id },
  });
  const customer = await prisma.customer.create({
    data: {
      organizationId: org.id,
      name: "Ficticio",
      email: `f-${suffix}@example.com`,
    },
  });
  const entry = await prisma.waitlistEntry.create({
    data: {
      organizationId: org.id,
      serviceId: service.id,
      customerId: customer.id,
      desiredFrom: new Date(start.getTime() - 3_600_000),
      desiredUntil: new Date(start.getTime() + 3_600_000),
      status: "NOTIFIED",
      notifiedAt: new Date(),
      notifyExpiresAt: new Date(expires),
      offeredStaffId: staff.id,
      offeredStartAt: start,
    },
  });
  entryId = entry.id;
  const heldStart = new Date(start.getTime() + 86_400_000);
  const held = await prisma.booking.create({
    data: {
      organizationId: org.id,
      locationId: location.id,
      staffId: staff.id,
      serviceId: service.id,
      customerId: customer.id,
      startAt: heldStart,
      endAt: new Date(heldStart.getTime() + 30 * 60_000),
      status: "PENDING_PAYMENT",
      expiresAt: new Date(Date.now() + 30 * 60_000),
      priceInCents: 5000,
    },
  });
  heldId = held.id;
});

test.afterAll(async () => {
  const where = { organizationId: org.id };
  await prisma.waitlistEntry.deleteMany({ where });
  await prisma.booking.deleteMany({ where });
  await prisma.customer.deleteMany({ where });
  await prisma.staffWorkingHours.deleteMany({ where });
  await prisma.staffService.deleteMany({ where });
  await prisma.service.deleteMany({ where });
  await prisma.staff.deleteMany({ where });
  await prisma.location.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

const claimUrl = (exp: number, token: string) =>
  getTenantUrl(
    org.slug,
    `/waitlist/claim?entry=${entryId}&expires=${exp}&token=${token}`,
  );

test("link da fila: token inválido e expirado não mostram a vaga", async ({
  page,
}) => {
  await page.goto(claimUrl(expires, "0".repeat(64)));
  await expect(page.getByText("Corte")).toHaveCount(0);
  const past = Date.now() - 1000;
  await page.goto(claimUrl(past, createWaitlistClaimToken(entryId, past)));
  await expect(page.getByText("Corte")).toHaveCount(0);
});

test("link da fila válido, sem login, mostra o horário no fuso do negócio e reserva", async ({
  page,
}) => {
  await page.goto(
    claimUrl(expires, createWaitlistClaimToken(entryId, expires)),
  );
  await expect(page.getByText("15:00")).toBeVisible();
  // Abrir o link não consome a vaga.
  expect(
    (await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entryId } }))
      .status,
  ).toBe("NOTIFIED");
  await page.locator("main button").click();
  await expect(page).toHaveURL(/\/booking\/status/, { timeout: 20_000 });
  await expect(page.getByText("15:00").first()).toBeVisible();
  await expect(page.getByText(/pagamento confirmado/i)).toHaveCount(0);
});

test("URL de status adulterada não afirma pagamento", async ({ page }) => {
  await page.goto(getTenantUrl(org.slug, "/?booking=success"));
  await expect(page.getByText(/pagamento confirmado/i)).toHaveCount(0);
  await page.goto(
    getTenantUrl(
      org.slug,
      `/booking/status?booking=${heldId}&expires=${expires}&token=abc`,
    ),
  );
  await expect(page.getByText(/pagamento confirmado/i)).toHaveCount(0);
  await expect(page.getByText("Corte")).toHaveCount(0);
});

test("pagamento pendente: desistir mantém o horário; confirmar libera", async ({
  page,
}) => {
  await page.goto(getTenantUrl(org.slug, bookingStatusPath(heldId)));
  await expect(page.getByText(/pagamento confirmado/i)).toHaveCount(0);
  const outline = page.locator("main button").nth(1);
  await outline.click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button").first().click();
  await expect(dialog).toHaveCount(0);
  expect(
    (await prisma.booking.findUniqueOrThrow({ where: { id: heldId } })).status,
  ).toBe("PENDING_PAYMENT");
  await outline.click();
  await dialog.getByRole("button").last().click();
  await expect
    .poll(
      async () =>
        (await prisma.booking.findUniqueOrThrow({ where: { id: heldId } }))
          .status,
    )
    .toBe("CANCELLED");
  await expect(page.locator("main button")).toHaveCount(0);
});
