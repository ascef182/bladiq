import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/** Página pública do salão: o que o cliente vê ao ler o QR code. */

const org = { id: randomUUID(), slug: `salao-${randomUUID().slice(0, 6)}` };
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({
    data: { id: org.id, name: "Studio Vitrine", slug: org.slug, timezone: "America/Sao_Paulo", defaultLocale: "en" },
  });
  const location = await prisma.location.create({
    data: {
      organizationId: org.id,
      name: "Filial",
      addressLine1: "Rua das Flores, 100",
      postalCode: "01310-100",
      city: "São Paulo",
      phone: "11 3000-0000",
      description: "Corte e barba com hora marcada.",
    },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Corte Vitrine", durationMinutes: 40, priceInCents: 5000 },
  });
  const staff = await prisma.staff.create({
    data: { organizationId: org.id, locationId: location.id, displayName: "Marina Souza", jobTitle: "Barbeira" },
  });
  await prisma.staffService.create({ data: { organizationId: org.id, staffId: staff.id, serviceId: service.id } });
  await prisma.staffWorkingHours.createMany({
    data: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      organizationId: org.id,
      staffId: staff.id,
      weekday,
      startTime: "09:00",
      endTime: "18:00",
    })),
  });
});

test.afterAll(async () => {
  await prisma.staffWorkingHours.deleteMany({ where: { organizationId: org.id } });
  await prisma.staffService.deleteMany({ where: { organizationId: org.id } });
  await prisma.service.deleteMany({ where: { organizationId: org.id } });
  await prisma.staff.deleteMany({ where: { organizationId: org.id } });
  await prisma.location.deleteMany({ where: { organizationId: org.id } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

for (const [device, viewport] of [
  ["celular", { width: 390, height: 844 }],
  ["computador", { width: 1280, height: 800 }],
] as const) {
  test(`mostra endereço, ações, horário, serviços e equipe (${device})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(getTenantUrl(org.slug, "/"));

    await expect(page.getByRole("heading", { level: 1, name: "Studio Vitrine" })).toBeVisible();
    await expect(page.getByText("Rua das Flores, 100 · São Paulo")).toBeVisible();
    await expect(page.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:1130000000");
    await expect(page.getByRole("link", { name: "Directions" })).toHaveAttribute("href", /google\.com\/maps.*Flores/);
    await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
    await expect(page.getByText("Today: 09:00–18:00")).toBeVisible();
    await expect(page.getByText("Corte Vitrine")).toBeVisible();
    await expect(page.getByText("Marina Souza")).toBeVisible();
    await expect(page.getByText("Corte e barba com hora marcada.")).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, "sem rolagem horizontal").toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "Got it" }).click();
    await page.screenshot({ path: `test-results/salao-${device}.png`, fullPage: true });
    await page.getByRole("button", { name: "Book", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}

test("compartilhar avisa que copiou o link mesmo sem menu nativo nem área de transferência segura", async ({ page }) => {
  // O endereço de teste é http (sem contexto seguro): navigator.share e navigator.clipboard não existem.
  await page.goto(getTenantUrl(org.slug, "/"));
  expect(await page.evaluate(() => typeof navigator.clipboard)).toBe("undefined");

  await page.getByRole("button", { name: "Share" }).click();

  await expect(page.getByText("Link copied.")).toBeVisible();
});

test("'Voltar' leva ao app de descoberta, inclusive para quem chegou direto pelo QR code", async ({ page }) => {
  await page.goto(getTenantUrl(org.slug, "/")); // sem histórico: como quem abriu o QR
  const back = page.getByRole("link", { name: "Back" });
  await expect(back).toHaveAttribute("href", getTenantUrl("app"));

  await back.click();

  await page.waitForURL((url) => url.hostname.startsWith("app."));
});
