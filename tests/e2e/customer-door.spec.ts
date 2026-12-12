import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Porta do cliente: a entrada de cliente vive no app (app.{raiz}). A página do
 * negócio não tem cadastro próprio: leva ao app e a pessoa volta ao negócio.
 */

const PASSWORD = "e2e-customer-door-1";
const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `porta-${suffix}` };
const userId = randomUUID();
const email = `cliente-${suffix}@example.com`;
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({ data: { id: org.id, name: "Studio Porta", slug: org.slug, defaultLocale: "en" } });
  await prisma.user.create({ data: { id: userId, name: "Cliente Porta", email, emailVerified: true } });
  await prisma.account.create({
    data: { id: randomUUID(), userId, providerId: "credential", accountId: userId, password: await hashPassword(PASSWORD) },
  });
});

test.afterAll(async () => {
  await prisma.customer.deleteMany({ where: { organizationId: org.id } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.account.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

async function fillCredentials(page: Page) {
  const emailField = page.getByLabel("Email");
  const passwordField = page.getByLabel("Password", { exact: true });
  // Em desenvolvimento a página pode terminar de montar depois do primeiro preenchimento
  // e zerar os campos: repete até o valor realmente ficar guardado.
  await expect(async () => {
    await emailField.fill(email);
    await passwordField.fill(PASSWORD);
    await expect(emailField).toHaveValue(email);
    await expect(passwordField).toHaveValue(PASSWORD);
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("o login de cliente do negócio leva ao app e volta ao negócio depois de entrar", async ({ page }) => {
  await page.goto(getTenantUrl(org.slug, "/account/sign-in"));

  await page.waitForURL((url) => url.hostname.startsWith("app."));
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe(getTenantUrl(org.slug, "/account"));

  await fillCredentials(page);

  await page.waitForURL((url) => url.hostname.startsWith(`${org.slug}.`) && url.pathname === "/account", { timeout: 30_000 });
});

test("endereço de retorno de fora do nosso domínio é ignorado", async ({ page }) => {
  await page.goto(getTenantUrl("app", `/account/sign-in?returnTo=${encodeURIComponent("https://evil.example/roubo")}`));
  await fillCredentials(page);

  await page.waitForURL((url) => url.hostname.startsWith("app.") && url.pathname === "/account", { timeout: 30_000 });
  expect(new URL(page.url()).hostname).not.toContain("evil");
});

test("quem já está logado e abre o login do negócio vai direto ao retorno, sem formulário", async ({ page }) => {
  await page.goto(getTenantUrl("app", "/account/sign-in"));
  await fillCredentials(page);
  await page.waitForURL((url) => url.hostname.startsWith("app.") && url.pathname === "/account", { timeout: 30_000 });

  await page.goto(getTenantUrl(org.slug, "/account/sign-in"));

  await page.waitForURL((url) => url.hostname.startsWith(`${org.slug}.`) && url.pathname === "/account");
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
});
