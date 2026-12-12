import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  test,
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type Browser,
} from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getRootUrl, getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";
import { totp } from "../helpers/totp";

/**
 * Demonstração local do painel do super admin e do isolamento entre contas.
 * NÃO roda na suíte normal: só com PAINEL_DEMO=1 (e PAINEL_DEMO_OUT com a pasta
 * das fotos). Diferente dos outros specs, os dados ficam no banco da sessão
 * para quem quiser navegar depois. Só contas de teste (@example.com).
 */

// Demonstração manual: o teste só é registrado com PAINEL_DEMO=1.
const DEMO_ATIVA = Boolean(process.env.PAINEL_DEMO);

const OUT = process.env.PAINEL_DEMO_OUT ?? "test-results/painel-demo";
const PASSWORD = "demo-painel-local-1";
const DAY = 24 * 60 * 60 * 1000;
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const contexts: APIRequestContext[] = [];

type OrgSeed = {
  slug: string;
  name: string;
  status: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED";
  plan: "SOLO" | "EQUIPE" | "BARBEARIA" | null;
  connect: "none" | "pending" | "enabled";
  cancelAtPeriodEnd?: boolean;
  trialDaysLeft?: number;
  createdDaysAgo: number;
  paid: {
    mode: "DEPOSIT" | "FULL_PREPAYMENT";
    received: number;
    refunded?: number;
  }[];
};

const ORGS: OrgSeed[] = [
  {
    slug: "demo-alfa",
    name: "Barbearia Alfa",
    status: "ACTIVE",
    plan: "EQUIPE",
    connect: "enabled",
    createdDaysAgo: 80,
    paid: [
      { mode: "DEPOSIT", received: 3000 },
      { mode: "FULL_PREPAYMENT", received: 8000 },
      { mode: "DEPOSIT", received: 3000, refunded: 3000 },
    ],
  },
  {
    slug: "demo-beta",
    name: "Studio Beta",
    status: "ACTIVE",
    plan: "SOLO",
    connect: "enabled",
    createdDaysAgo: 25,
    paid: [{ mode: "FULL_PREPAYMENT", received: 6500 }],
  },
  {
    slug: "demo-gama",
    name: "Salão Gama",
    status: "TRIALING",
    plan: null,
    connect: "none",
    trialDaysLeft: 3,
    createdDaysAgo: 11,
    paid: [],
  },
  {
    slug: "demo-delta",
    name: "Barbearia Delta",
    status: "PAST_DUE",
    plan: "BARBEARIA",
    connect: "pending",
    createdDaysAgo: 120,
    paid: [],
  },
  {
    slug: "demo-epsilon",
    name: "Espaço Épsilon",
    status: "CANCELED",
    plan: "SOLO",
    connect: "none",
    createdDaysAgo: 200,
    paid: [],
  },
  {
    slug: "demo-zeta",
    name: "Clínica Zeta",
    status: "ACTIVE",
    plan: "SOLO",
    connect: "none",
    cancelAtPeriodEnd: true,
    createdDaysAgo: 4,
    paid: [],
  },
];

const people = {
  donoAlfa: {
    id: randomUUID(),
    email: "dono.alfa@example.com",
    name: "Dono Alfa (teste)",
  },
  donoBeta: {
    id: randomUUID(),
    email: "dono.beta@example.com",
    name: "Dono Beta (teste)",
  },
  cliente1: {
    id: randomUUID(),
    email: "cliente.um@example.com",
    name: "Cliente Um (teste)",
  },
  cliente2: {
    id: randomUUID(),
    email: "cliente.dois@example.com",
    name: "Cliente Dois (teste)",
  },
  superTeste: {
    id: randomUUID(),
    email: "super.teste@example.com",
    name: "Super Admin (teste)",
  },
  superSem2fa: {
    id: randomUUID(),
    email: "super.sem2fa@example.com",
    name: "Super Admin sem 2FA (teste)",
  },
};

async function signIn(email: string, slug: string): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext();
  contexts.push(ctx);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await ctx.post(
      getTenantUrl(slug, "/api/auth/sign-in/email"),
      {
        headers: { origin: getTenantUrl(slug) },
        data: { email, password: PASSWORD },
      },
    );
    if (response.status() === 200) return ctx;
    if (response.status() !== 429)
      throw new Error(`login falhou: ${response.status()}`);
    await new Promise((resolve) => setTimeout(resolve, 62_000));
  }
  throw new Error("login limitado");
}

async function enableTwoFactor(
  ctx: APIRequestContext,
  slug: string,
): Promise<string> {
  const origin = getTenantUrl(slug);
  const enable = await ctx.post(
    getTenantUrl(slug, "/api/auth/two-factor/enable"),
    { headers: { origin }, data: { password: PASSWORD } },
  );
  expect(enable.status()).toBe(200);
  const { totpURI } = (await enable.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret") ?? "";
  const verify = await ctx.post(
    getTenantUrl(slug, "/api/auth/two-factor/verify-totp"),
    { headers: { origin }, data: { code: totp(secret) } },
  );
  expect(verify.status()).toBe(200);
  return secret;
}

async function signInWithTotp(
  email: string,
  slug: string,
  secret: string,
): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext();
  contexts.push(ctx);
  const origin = getTenantUrl(slug);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await ctx.post(
      getTenantUrl(slug, "/api/auth/sign-in/email"),
      { headers: { origin }, data: { email, password: PASSWORD } },
    );
    if (response.status() === 429) {
      await new Promise((resolve) => setTimeout(resolve, 62_000));
      continue;
    }
    expect(response.status()).toBe(200);
    const verify = await ctx.post(
      getTenantUrl(slug, "/api/auth/two-factor/verify-totp"),
      { headers: { origin }, data: { code: totp(secret) } },
    );
    expect(verify.status()).toBe(200);
    return ctx;
  }
  throw new Error("login com 2FA limitado");
}

/** Abre a página como a pessoa logada (cookies reais do login por API) e tira a foto. */
async function shoot(
  browser: Browser,
  ctx: APIRequestContext,
  url: string,
  file: string,
  viewport = { width: 1280, height: 900 },
  options: { fullPage?: boolean; scrollMainBy?: number } = {},
) {
  const context = await browser.newContext({
    storageState: await ctx.storageState(),
    viewport,
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  if (options.scrollMainBy) {
    // O conteúdo rola dentro do casco; o menu lateral não pode se mexer.
    await page.evaluate((by) => {
      const main = document.querySelector("main");
      if (main) main.scrollTop = by;
    }, options.scrollMainBy);
  }
  await page.screenshot({
    path: path.join(OUT, file),
    fullPage: options.fullPage ?? true,
  });
  const finalUrl = page.url();
  await context.close();
  return finalUrl;
}

test.beforeAll(async () => {
  test.setTimeout(600_000);
  assertSafeToSeed();
  // O login por API não resolve o desafio anti-robô: a demo exige o servidor sem as chaves.
  if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || process.env.TURNSTILE_SECRET_KEY) {
    throw new Error("Rode a demo com o servidor sem as chaves do Turnstile.");
  }
  // Os dados ficam no banco para navegar depois; uma nova rodada recomeça do zero.
  await prisma.organization.deleteMany({ where: { slug: { in: ORGS.map((o) => o.slug) } } });
  await prisma.user.deleteMany({
    where: { email: { in: Object.values(people).map((p) => p.email) } },
  });
  mkdirSync(OUT, { recursive: true });
  const passwordHash = await hashPassword(PASSWORD);
  const now = Date.now();

  for (const seed of ORGS) {
    const org = await prisma.organization.create({
      data: {
        id: randomUUID(),
        name: seed.name,
        slug: seed.slug,
        timezone: "America/Sao_Paulo",
        subscriptionStatus: seed.status,
        subscriptionPlan: seed.plan,
        cancelAtPeriodEnd: seed.cancelAtPeriodEnd ?? false,
        trialEndsAt: seed.trialDaysLeft
          ? new Date(now + seed.trialDaysLeft * DAY)
          : null,
        stripeConnectAccountId:
          seed.connect === "none" ? null : `acct_demo_${seed.slug}`,
        chargesEnabled: seed.connect === "enabled",
        createdAt: new Date(now - seed.createdDaysAgo * DAY),
      },
    });
    if (seed.paid.length === 0) continue;
    const location = await prisma.location.create({
      data: {
        organizationId: org.id,
        name: "Unidade",
        addressLine1: "Rua A, 1",
        postalCode: "01000-000",
        city: "São Paulo",
      },
    });
    const staff = await prisma.staff.create({
      data: {
        organizationId: org.id,
        locationId: location.id,
        displayName: "Profissional",
      },
    });
    const service = await prisma.service.create({
      data: {
        organizationId: org.id,
        name: "Corte",
        durationMinutes: 30,
        priceInCents: 8000,
      },
    });
    const customer = await prisma.customer.create({
      data: {
        organizationId: org.id,
        name: "Cliente Exemplo",
        email: `exemplo-${seed.slug}@example.com`,
      },
    });
    for (const [index, payment] of seed.paid.entries()) {
      const startAt = new Date(now + (index + 1) * 2 * 60 * 60 * 1000);
      await prisma.booking.create({
        data: {
          organizationId: org.id,
          locationId: location.id,
          staffId: staff.id,
          serviceId: service.id,
          customerId: customer.id,
          startAt,
          endAt: new Date(startAt.getTime() + 30 * 60_000),
          status: "CONFIRMED",
          priceInCents: 8000,
          currency: "BRL",
          paymentMode: payment.mode,
          paymentStatus: payment.refunded ? "REFUNDED" : "PAID",
          paymentReceivedInCents: payment.received,
          refundedAmountInCents: payment.refunded ?? 0,
          paidAt: new Date(now - (index + 1) * DAY),
        },
      });
    }
  }

  for (const person of Object.values(people)) {
    await prisma.user.create({
      data: {
        id: person.id,
        name: person.name,
        email: person.email,
        emailVerified: true,
        ...(person === people.superTeste || person === people.superSem2fa
          ? { role: "superadmin" }
          : {}),
      },
    });
    await prisma.account.create({
      data: {
        id: randomUUID(),
        userId: person.id,
        providerId: "credential",
        accountId: person.id,
        password: passwordHash,
      },
    });
  }
  const grace = new Date(now + 7 * DAY);
  const alfa = await prisma.organization.findUniqueOrThrow({
    where: { slug: "demo-alfa" },
  });
  const beta = await prisma.organization.findUniqueOrThrow({
    where: { slug: "demo-beta" },
  });
  await prisma.member.create({
    data: {
      id: randomUUID(),
      organizationId: alfa.id,
      userId: people.donoAlfa.id,
      role: "owner",
      mfaGracePeriodEndsAt: grace,
    },
  });
  await prisma.member.create({
    data: {
      id: randomUUID(),
      organizationId: beta.id,
      userId: people.donoBeta.id,
      role: "owner",
      mfaGracePeriodEndsAt: grace,
    },
  });
  await prisma.customer.updateMany({
    where: { organizationId: alfa.id },
    data: {
      userId: people.cliente1.id,
      name: people.cliente1.name,
      email: people.cliente1.email,
    },
  });
});

test.afterAll(async () => {
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
  await prisma.$disconnect();
});

if (DEMO_ATIVA) {
  test("fotos: painel do super admin, isolamento entre contas e bloqueios", async ({
    browser,
  }) => {
    // Cobre as esperas de até 62s quando o login bate no limite de tentativas.
    test.setTimeout(600_000);
    const results: Record<string, string> = {};

    // 1) Super admin com 2FA real: ativa pela API e entra com senha + código.
    const setup = await signIn(people.superTeste.email, "demo-alfa");
    const secret = await enableTwoFactor(setup, "demo-alfa");
    const superAdmin = await signInWithTotp(
      people.superTeste.email,
      "demo-alfa",
      secret,
    );
    results.superadmin = await shoot(
      browser,
      superAdmin,
      getRootUrl("/superadmin"),
      "01-superadmin-painel.png",
      { width: 1366, height: 2300 },
    );
    results.superadminCelular = await shoot(
      browser,
      superAdmin,
      getRootUrl("/superadmin"),
      "01b-superadmin-celular.png",
      { width: 390, height: 2800 },
    );
    results.superadminTela = await shoot(
      browser,
      superAdmin,
      getRootUrl("/superadmin"),
      "01d-superadmin-tela-1440x900.png",
      { width: 1440, height: 900 },
      { fullPage: false },
    );
    results.superadminRolado = await shoot(
      browser,
      superAdmin,
      getRootUrl("/superadmin"),
      "01e-superadmin-rolado.png",
      { width: 1440, height: 900 },
      { fullPage: false, scrollMainBy: 1100 },
    );
    results.superadminFilas = await shoot(
      browser,
      superAdmin,
      getRootUrl("/superadmin/queues"),
      "01c-superadmin-filas.png",
      { width: 1366, height: 800 },
    );

    // 2) Super admin que ainda não ativou o 2FA: só o aviso, sem nenhum número.
    const superSem2fa = await signIn(people.superSem2fa.email, "demo-alfa");
    results.superSem2fa = await shoot(
      browser,
      superSem2fa,
      getRootUrl("/superadmin"),
      "02-superadmin-sem-2fa-bloqueado.png",
      { width: 900, height: 700 },
    );

    // 3) Dono do negócio A: o próprio painel; depois tenta o painel do negócio B.
    const donoAlfa = await signIn(people.donoAlfa.email, "demo-alfa");
    results.donoAlfaPainel = await shoot(
      browser,
      donoAlfa,
      getTenantUrl("demo-alfa", "/dashboard/customers"),
      "03-dono-alfa-no-proprio-painel.png",
    );
    results.donoAlfaNoBeta = await shoot(
      browser,
      donoAlfa,
      getTenantUrl("demo-beta", "/dashboard/customers"),
      "04-dono-alfa-tenta-painel-do-beta.png",
      { width: 900, height: 700 },
    );

    // 4) Dono tentando o painel de super admin.
    results.donoNoSuper = await shoot(
      browser,
      donoAlfa,
      getRootUrl("/superadmin"),
      "05-dono-tenta-superadmin.png",
      { width: 900, height: 700 },
    );

    // 5) Cliente: as próprias reservas; depois tenta o painel do negócio.
    const cliente1 = await signIn(people.cliente1.email, "demo-alfa");
    results.clienteReservas = await shoot(
      browser,
      cliente1,
      getTenantUrl("demo-alfa", "/account/bookings"),
      "06-cliente-minhas-reservas.png",
      { width: 480, height: 900 },
    );
    results.clienteNoPainel = await shoot(
      browser,
      cliente1,
      getTenantUrl("demo-alfa", "/dashboard/customers"),
      "07-cliente-tenta-painel.png",
      { width: 900, height: 700 },
    );

    writeFileSync(
      path.join(OUT, "destinos-finais.json"),
      JSON.stringify(results, null, 2),
    );
    expect(results.superadmin).toContain("/superadmin");
  });
}
