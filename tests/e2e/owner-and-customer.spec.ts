import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getRootUrl, getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Três coisas que o dono percebeu em produção:
 * - a moeda do negócio tem de valer no painel e nos serviços criados;
 * - conta que entra com Google (sem senha) ativa o 2FA sem pedir senha;
 * - o link do cliente (app.) e o do dono (raiz) são claramente diferentes.
 */

const PASSWORD = "e2e-owner-password-1";
const slug = `own-${randomUUID().slice(0, 6)}`;
const orgId = randomUUID();
const email = `owner-${randomUUID().slice(0, 6)}@example.com`;
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

test.describe("dono do negócio", () => {
  test.beforeAll(async () => {
    assertSafeToSeed();
    // USD de propósito: diferente do padrão da coluna (BRL), para provar que vem do negócio.
    await prisma.organization.create({
      data: { id: orgId, name: `Own ${slug}`, slug, timezone: "America/New_York", defaultLocale: "en", currency: "USD" },
    });
  });

  test.afterAll(async () => {
    const ids = (await prisma.user.findMany({ where: { email } })).map((u) => u.id);
    await prisma.service.deleteMany({ where: { organizationId: orgId } });
    await prisma.member.deleteMany({ where: { organizationId: orgId } });
    await prisma.twoFactor.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.account.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.$disconnect();
  });

  test("serviço usa a moeda do negócio e conta sem senha ativa o 2FA direto", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("aparatus:tour-dismissed", "1"));
    await page.goto(getTenantUrl(slug, "/sign-up"));
    await page.getByLabel("Name").fill("Owner");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.member.create({ data: { id: randomUUID(), organizationId: orgId, userId: user.id, role: "owner" } });

    await page.goto(getTenantUrl(slug, "/dashboard/services"));
    await page.getByRole("button", { name: "New service" }).first().click();
    await expect(page.getByLabel("Price (USD)")).toBeVisible();
    await page.getByLabel("Name", { exact: false }).first().fill("Haircut");
    await page.getByLabel("Price (USD)").fill("25");
    await page.getByRole("dialog").locator('button[type="submit"]').click();
    await expect.poll(async () => (await prisma.service.findFirst({ where: { organizationId: orgId } }))?.currency).toBe("USD");

    // Conta Google = sem senha gravada.
    await prisma.account.updateMany({ where: { userId: user.id }, data: { password: null, providerId: "google" } });
    await page.goto(getTenantUrl(slug, "/dashboard/settings"));
    await page.getByRole("tab", { name: "Security" }).click();
    await page.getByRole("button", { name: "Enable 2FA" }).click();
    await expect(page.getByRole("img", { name: "QR code to set up your authenticator" })).toBeVisible();
    await expect(page.getByPlaceholder("Your password")).toHaveCount(0);
  });
});

test.describe("link do cliente e link do dono", () => {
  test.use({ locale: "pt-BR" });

  test("cada um tem título próprio; só o site de negócios aponta para o app", async ({ page }) => {
    await page.goto(getTenantUrl("app"));
    await expect(page).toHaveTitle("Bladiq: encontre e agende perto de você");
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Bladiq: encontre e agende perto de você");
    await expect(page.getByRole("link", { name: "Tenho um negócio" })).toHaveCount(0);

    await page.goto(getRootUrl("/"));
    await expect(page).toHaveTitle("Bladiq para negócios: agenda online e pagamentos");
    await expect(page.getByRole("link", { name: "Quero marcar um horário" })).toHaveAttribute("href", getTenantUrl("app"));
  });
});
