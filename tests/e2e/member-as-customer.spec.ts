import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Member (equipe) e Customer (cliente) são vínculos independentes da mesma conta.
 * O dono pode reservar como cliente do próprio negócio, sem perder nem ganhar
 * permissão no painel. A página só deixa claro em qual papel ele está.
 */

const PASSWORD = "e2e-team-notcustomer-1";
const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `equipe-${suffix}` };
const ownerId = randomUUID();
const ownerEmail = `dono-${suffix}@example.com`;
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({ data: { id: org.id, name: "Studio Equipe", slug: org.slug, defaultLocale: "en" } });
  const location = await prisma.location.create({
    data: { organizationId: org.id, name: "F", addressLine1: "Rua A, 1", postalCode: "01000-000", city: "São Paulo" },
  });
  const service = await prisma.service.create({
    data: { organizationId: org.id, name: "Corte Equipe", durationMinutes: 30, priceInCents: 4000 },
  });
  const staff = await prisma.staff.create({
    data: { organizationId: org.id, locationId: location.id, displayName: "Ana Prof" },
  });
  await prisma.staffService.create({ data: { organizationId: org.id, staffId: staff.id, serviceId: service.id } });
  await prisma.staffWorkingHours.create({
    data: { organizationId: org.id, staffId: staff.id, weekday: 1, startTime: "09:00", endTime: "18:00" },
  });
  await prisma.user.create({ data: { id: ownerId, name: "Dono Equipe", email: ownerEmail, emailVerified: true } });
  await prisma.account.create({
    data: { id: randomUUID(), userId: ownerId, providerId: "credential", accountId: ownerId, password: await hashPassword(PASSWORD) },
  });
  await prisma.member.create({
    data: {
      id: randomUUID(),
      organizationId: org.id,
      userId: ownerId,
      role: "owner",
      mfaGracePeriodEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
});

test.afterAll(async () => {
  await prisma.customer.deleteMany({ where: { organizationId: org.id } });
  await prisma.staffWorkingHours.deleteMany({ where: { organizationId: org.id } });
  await prisma.staffService.deleteMany({ where: { organizationId: org.id } });
  await prisma.service.deleteMany({ where: { organizationId: org.id } });
  await prisma.staff.deleteMany({ where: { organizationId: org.id } });
  await prisma.location.deleteMany({ where: { organizationId: org.id } });
  await prisma.member.deleteMany({ where: { organizationId: org.id } });
  await prisma.session.deleteMany({ where: { userId: ownerId } });
  await prisma.account.deleteMany({ where: { userId: ownerId } });
  await prisma.user.deleteMany({ where: { id: ownerId } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

async function signInAsOwner(page: import("@playwright/test").Page) {
  await page.goto(getTenantUrl(org.slug, "/account/sign-in"));
  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password", { exact: true });
  // Em modo de desenvolvimento a página pode terminar de montar depois do primeiro
  // preenchimento e zerar os campos. Repete até o valor realmente ficar guardado.
  await expect(async () => {
    await email.fill(ownerEmail);
    await password.fill(PASSWORD);
    await expect(email).toHaveValue(ownerEmail);
    await expect(password).toHaveValue(PASSWORD);
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Sign in" }).click();
  // Só "/account": o regex solto também casaria com /account/sign-in, a própria página de login.
  await page.waitForURL((url) => url.pathname === "/account", { timeout: 30_000 });
}

test("na página pública o dono vê o aviso de papel e continua podendo reservar", async ({ page }) => {
  await signInAsOwner(page);
  await page.goto(getTenantUrl(org.slug, "/"));

  await expect(page.getByText("You are signed in as part of this business's team")).toBeVisible();
  await expect(page.getByText("Your team permissions do not change.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Book", exact: true })).toBeEnabled();
});

test("na área da conta o dono tem perfil de cliente próprio e o painel segue com o papel de dono", async ({ page }) => {
  await signInAsOwner(page);
  await page.goto(getTenantUrl(org.slug, "/account"));
  await expect(page.getByRole("link", { name: "My bookings" }).first()).toBeVisible();

  const customers = await prisma.customer.findMany({ where: { organizationId: org.id, userId: ownerId } });
  expect(customers).toHaveLength(1);
  const member = await prisma.member.findFirstOrThrow({ where: { organizationId: org.id, userId: ownerId } });
  expect(member.role).toBe("owner");

  await page.goto(getTenantUrl(org.slug, "/dashboard"));
  await expect(page).toHaveURL(/\/dashboard/);
});

test("'Use another account' encerra a sessão e leva ao login do app, com retorno ao negócio", async ({ page }) => {
  await signInAsOwner(page);
  await page.goto(getTenantUrl(org.slug, "/"));
  await page.getByRole("button", { name: "Use another account" }).click();

  // Primeira visita a esta rota em desenvolvimento pode demorar a compilar.
  await page.waitForURL((url) => url.hostname.startsWith("app.") && url.pathname === "/account/sign-in", { timeout: 45_000 });
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await page.goto(getTenantUrl(org.slug, "/"));
  await expect(page.getByText("You are signed in as part of this business's team")).toHaveCount(0);
});
