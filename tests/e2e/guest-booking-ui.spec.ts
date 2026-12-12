import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Reserva sem conta pela tela do negócio, do serviço até "reserva confirmada".
 * Roda com o Turnstile desligado e também com as chaves de teste da Cloudflare
 * (o widget precisa estar no passo de dados, ao lado do botão de confirmar).
 */

const suffix = randomUUID().slice(0, 6);
const org = { id: randomUUID(), slug: `guest-${suffix}` };
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({
    data: { id: org.id, name: "Barbearia Convidado", slug: org.slug, timezone: "America/Sao_Paulo", subscriptionStatus: "ACTIVE" },
  });
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "F", addressLine1: "Rua A, 1", postalCode: "01000-000", city: "São Paulo" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Corte Convidado", durationMinutes: 30, priceInCents: 4000, paymentMode: "ON_SITE" },
  });
  const staff = await prisma.staff.create({ data: { organizationId: org.id, locationId: location.id, displayName: "Ana" } });
  await prisma.staffService.create({ data: { organizationId: org.id, staffId: staff.id, serviceId: service.id } });
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await prisma.staffWorkingHours.create({
      data: { organizationId: org.id, staffId: staff.id, weekday, startTime: "08:00", endTime: "20:00" },
    });
  }
});

test.afterAll(async () => {
  await prisma.booking.deleteMany({ where: { organizationId: org.id } });
  await prisma.customer.deleteMany({ where: { organizationId: org.id } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

test("convidado reserva do serviço até a confirmação", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(getTenantUrl(org.slug, "/"));
  await page.getByRole("button", { name: "Entendi" }).click().catch(() => {});
  await page.getByRole("button", { name: "Reservar", exact: true }).first().click();

  const target = new Date(Date.now() + 2 * 86_400_000);
  const iso = target.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const day = page.locator(`[data-day="${iso}"] button`);
  if (!(await day.isVisible())) await page.getByRole("button", { name: /próximo|next/i }).click();
  await day.click();
  await page.getByTestId("availability-slot").first().click();
  await page.getByRole("button", { name: "Continuar" }).click();

  await page.getByLabel(/nome/i).fill("Convidada Teste");
  await page.getByLabel(/e-?mail/i).fill(`convidada-${suffix}@example.com`);
  if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) {
    // Chave de teste da Cloudflare: o desafio aprova sozinho e grava o token.
    await expect(page.locator('input[name="cf-turnstile-response"]')).not.toHaveValue("", { timeout: 20_000 });
  }
  await page.getByRole("button", { name: "Confirmar reserva" }).click();

  await expect(page.getByText(/reserva confirmada/i).first()).toBeVisible({ timeout: 20_000 });
  const booking = await prisma.booking.findFirst({ where: { organizationId: org.id } });
  expect(booking?.status).toBe("CONFIRMED");
});
