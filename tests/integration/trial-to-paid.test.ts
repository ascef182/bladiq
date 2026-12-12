import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => {
  // lib/stripe lê os preços ao ser importado.
  process.env.STRIPE_PRICE_EQUIPE_MONTHLY = "price_test_equipe";
  process.env.NEXT_PUBLIC_APP_URL ||= "http://localhost:3000";
  return { host: "", sessionUserId: "" };
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: {
          id: mocks.sessionUserId,
          name: "Dona",
          email: "dona@example.com",
          twoFactorEnabled: true,
          role: "user",
        },
        session: { id: "s" },
      }),
    },
  },
}));

import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { publicTenantActionClient, staffWriteActionClient } from "@/lib/safe-action";
import { createSubscriptionCheckout } from "@/app/_actions/create-subscription-checkout";
import { createBillingPortal } from "@/app/_actions/create-billing-portal";
import { listBusinessesByCity } from "@/lib/services/directory-service";
import { GET as sitemap } from "@/app/sitemap.xml/route";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/tenant-context";
import { POST as billingWebhook } from "@/app/api/stripe/billing/webhook/route";

/**
 * O caminho do dinheiro: 7 dias grátis sem cartão, bloqueio, pagamento e volta
 * do acesso, com o webhook REAL (assinatura Stripe verificada) gravando no
 * Postgres e a cadeia REAL de autorização decidindo quem pode o quê.
 */

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";
const SECRET = "whsec_test_trial_to_paid";
process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;

const DAY_MS = 24 * 60 * 60 * 1000;
const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000";
const orgIds: string[] = [];
const userIds: string[] = [];
const eventIds: string[] = [];

const write = staffWriteActionClient({ service: ["manage"] })
  .inputSchema(z.object({}))
  .action(async () => "gravou");
const publicBooking = publicTenantActionClient
  .inputSchema(z.object({}))
  .action(async () => "reservou");

/** Negócio criado há `ageDays` dias, com a dona logada no subdomínio dele. */
async function seedOrg(ageDays: number, extra: Record<string, unknown> = {}, role = "owner") {
  const id = randomUUID();
  const slug = `pay-${id.slice(0, 8)}`;
  const userId = randomUUID();
  orgIds.push(id);
  userIds.push(userId);
  await prisma.organization.create({
    data: { id, slug, name: "Salão", createdAt: new Date(Date.now() - ageDays * DAY_MS), ...extra },
  });
  await prisma.user.create({ data: { id: userId, name: "Dona", email: `${userId}@example.com` } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: id, userId, role } });
  mocks.host = `${slug}.${rootDomain}`;
  mocks.sessionUserId = userId;
  return id;
}

async function stripeSends(
  organizationId: string,
  subscriptionId: string,
  status: string,
  type = "customer.subscription.updated",
  /** O que a API do Stripe responde hoje; por padrão, o mesmo estado do evento. */
  currentStatus = status,
) {
  const id = `evt_${randomUUID()}`;
  eventIds.push(id);
  const body = JSON.stringify({
    id,
    type,
    data: {
      object: {
        id: subscriptionId,
        status,
        cancel_at_period_end: false,
        metadata: { organizationId, plan: "EQUIPE" },
        items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
      },
    },
  });
  vi.spyOn(Object.getPrototypeOf(getStripe().subscriptions), "retrieve").mockResolvedValue({
    ...JSON.parse(body).data.object,
    status: currentStatus,
  });
  const response = await billingWebhook(
    new Request("http://test/api/stripe/billing/webhook", {
      method: "POST",
      body,
      headers: { "stripe-signature": getStripe().webhooks.generateTestHeaderString({ payload: body, secret: SECRET }) },
    }),
  );
  expect(response.status).toBe(200);
}

const stored = (id: string) => prisma.organization.findUniqueOrThrow({ where: { id } });
const newSubscription = () => `sub_${randomUUID().slice(0, 12)}`;

async function expectOpen() {
  expect((await write({}))?.data).toBe("gravou");
  expect((await publicBooking({}))?.data).toBe("reservou");
}
async function expectBlocked() {
  expect((await write({}))?.data).toBeUndefined();
  expect((await publicBooking({}))?.data).toBeUndefined();
}

afterAll(async () => {
  for (const id of orgIds) await runWithTenant(id, () => db.location.deleteMany({ where: { organizationId: id } }));
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await owner.stripeEvent.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await owner.$disconnect();
  }
  await prisma.$disconnect();
});

describe("7 dias grátis → pagamento → acesso", () => {
  test("no 6º dia, sem cartão, o negócio funciona", async () => {
    await seedOrg(6);
    await expectOpen();
  });

  test("no 8º dia sem assinatura: bloqueia escrita e reserva; o pagamento é gravado no banco e libera", async () => {
    const orgId = await seedOrg(8);
    await expectBlocked();

    const subscriptionId = newSubscription();
    await stripeSends(orgId, subscriptionId, "active", "customer.subscription.created");

    const org = await stored(orgId);
    expect(org.stripeSubscriptionId).toBe(subscriptionId);
    expect(org.status).toBe("ACTIVE");
    expect(org.subscriptionStatus).toBe("ACTIVE");
    expect(org.subscriptionPlan).toBe("EQUIPE");
    expect(org.subscriptionCurrentPeriodEnd!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY_MS);
    await expectOpen();
  });

  test("primeiro pagamento com confirmação do banco (incomplete → active) termina liberado", async () => {
    const orgId = await seedOrg(8);
    const subscriptionId = newSubscription();

    await stripeSends(orgId, subscriptionId, "incomplete", "customer.subscription.created");
    // Ainda não pagou: continua bloqueado, mas NÃO vira ex-cliente.
    expect((await stored(orgId)).status).toBe("TRIALING");
    expect((await stored(orgId)).stripeSubscriptionId).toBeNull();
    await expectBlocked();

    await stripeSends(orgId, subscriptionId, "active");
    expect((await stored(orgId)).subscriptionStatus).toBe("ACTIVE");
    await expectOpen();
  });

  test("pagamento abandonado durante o teste grátis não tira os dias que restam", async () => {
    const orgId = await seedOrg(2);
    const subscriptionId = newSubscription();

    await stripeSends(orgId, subscriptionId, "incomplete", "customer.subscription.created");
    await stripeSends(orgId, subscriptionId, "incomplete_expired");

    expect((await stored(orgId)).status).toBe("TRIALING");
    await expectOpen();
  });

  test("assinatura cancelada bloqueia; quando o Stripe volta a informar ativa, o acesso volta", async () => {
    const orgId = await seedOrg(30);
    const subscriptionId = newSubscription();
    await stripeSends(orgId, subscriptionId, "active", "customer.subscription.created");
    await stripeSends(orgId, subscriptionId, "unpaid");
    expect((await stored(orgId)).status).toBe("CHURNED");
    await expectBlocked();

    await stripeSends(orgId, subscriptionId, "active");

    expect((await stored(orgId)).status).toBe("ACTIVE");
    await expectOpen();
  });

  test("o cancelamento atrasado de uma assinatura antiga não derruba a assinatura nova", async () => {
    const orgId = await seedOrg(30);
    const oldSubscription = newSubscription();
    const currentSubscription = newSubscription();
    await stripeSends(orgId, currentSubscription, "active", "customer.subscription.created");

    await stripeSends(orgId, oldSubscription, "canceled", "customer.subscription.deleted");

    const org = await stored(orgId);
    expect(org.stripeSubscriptionId).toBe(currentSubscription);
    expect(org.status).toBe("ACTIVE");
    await expectOpen();
  });

  test("pagamento não reabre um negócio suspenso pela plataforma", async () => {
    const orgId = await seedOrg(30, { status: "SUSPENDED" });

    await stripeSends(orgId, newSubscription(), "active", "customer.subscription.created");

    expect((await stored(orgId)).status).toBe("SUSPENDED");
    await expectBlocked();
  });
});

/** Só a API do Stripe é simulada; autorização, banco e action são os reais. */
function fakeStripeSessions() {
  const stripe = getStripe();
  const checkout = vi
    .spyOn(Object.getPrototypeOf(stripe.checkout.sessions), "create")
    .mockResolvedValue({ url: "https://checkout.stripe.test/s" });
  const portal = vi
    .spyOn(Object.getPrototypeOf(stripe.billingPortal.sessions), "create")
    .mockResolvedValue({ url: "https://portal.stripe.test/s" });
  return { checkout, portal };
}

const canceled = (subscriptionId: string) => ({
  status: "CHURNED",
  subscriptionStatus: "CANCELED",
  stripeSubscriptionId: subscriptionId,
  stripeCustomerId: `cus_${randomUUID().slice(0, 12)}`,
});

describe("quem cancelou consegue voltar a pagar", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("a dona abre um novo checkout, paga e o negócio reabre", async () => {
    const orgId = await seedOrg(60, canceled(newSubscription()));
    const { checkout } = fakeStripeSessions();

    const result = await createSubscriptionCheckout({ plan: "EQUIPE" });

    expect(result?.data?.url).toBe("https://checkout.stripe.test/s");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({ subscription_data: { metadata: { organizationId: orgId, plan: "EQUIPE" } } }),
    );
    await stripeSends(orgId, newSubscription(), "active", "customer.subscription.created");
    expect((await stored(orgId)).status).toBe("ACTIVE");
    await expectOpen();
  });

  test("a dona acessa o portal para ver faturas", async () => {
    await seedOrg(60, canceled(newSubscription()));
    fakeStripeSessions();

    expect((await createBillingPortal())?.data?.url).toBe("https://portal.stripe.test/s");
  });

  test("liberar o pagamento não libera o resto do negócio cancelado", async () => {
    await seedOrg(60, canceled(newSubscription()));

    await expectBlocked();
  });

  test("quem não é dono não abre checkout de um negócio cancelado", async () => {
    await seedOrg(60, canceled(newSubscription()), "manager");
    const { checkout, portal } = fakeStripeSessions();

    expect((await createSubscriptionCheckout({ plan: "EQUIPE" }))?.serverError).toBe("Sem permissão para esta ação.");
    expect((await createBillingPortal())?.serverError).toBe("Sem permissão para esta ação.");
    expect(checkout).not.toHaveBeenCalled();
    expect(portal).not.toHaveBeenCalled();
  });

  test("negócio suspenso pela plataforma não paga para voltar", async () => {
    await seedOrg(60, { ...canceled(newSubscription()), status: "SUSPENDED" });
    const { checkout, portal } = fakeStripeSessions();

    expect((await createSubscriptionCheckout({ plan: "EQUIPE" }))?.serverError).toBe("Organização indisponível.");
    expect((await createBillingPortal())?.serverError).toBe("Organização indisponível.");
    expect(checkout).not.toHaveBeenCalled();
    expect(portal).not.toHaveBeenCalled();
  });

  test.each(["ACTIVE", "PAST_DUE", "TRIALING"])(
    "assinatura %s não abre um segundo checkout (cobrança em dobro)",
    async (subscriptionStatus) => {
      await seedOrg(30, {
        status: "ACTIVE",
        subscriptionStatus,
        stripeSubscriptionId: newSubscription(),
        stripeCustomerId: `cus_${randomUUID().slice(0, 12)}`,
      });
      const { checkout } = fakeStripeSessions();

      const result = await createSubscriptionCheckout({ plan: "EQUIPE" });

      expect(result?.serverError).toBe("Já existe uma assinatura. Use \"Gerenciar assinatura\".");
      expect(checkout).not.toHaveBeenCalled();
    },
  );
});

/** Negócio listado na vitrine, numa cidade só dele. */
async function seedListed(ageDays: number, extra: Record<string, unknown> = {}) {
  const orgId = await seedOrg(ageDays, { isListed: true, ...extra });
  const city = `Cidade ${orgId}`;
  await runWithTenant(orgId, () =>
    db.location.create({
      data: { organizationId: orgId, name: "Sede", addressLine1: "Rua 1", postalCode: "01310-100", city },
    }),
  );
  const slug = (await stored(orgId)).slug;
  return {
    orgId,
    inDirectory: async () => (await listBusinessesByCity(city)).length === 1,
    inSitemap: async () => {
      const response = await sitemap(new NextRequest("http://test/sitemap.xml", { headers: { host: `${slug}.${rootDomain}` } }));
      return (await response.text()).includes(slug);
    },
  };
}

const paying = (graceInDays: number) => ({
  status: "ACTIVE",
  subscriptionStatus: "PAST_DUE",
  stripeSubscriptionId: newSubscription(),
  stripeCustomerId: `cus_${randomUUID().slice(0, 12)}`,
  gracePeriodEndsAt: new Date(Date.now() + graceInDays * DAY_MS),
});

describe("vitrine pública acompanha o acesso", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("teste grátis em andamento aparece na vitrine e no sitemap", async () => {
    const shop = await seedListed(6);
    expect(await shop.inDirectory()).toBe(true);
    expect(await shop.inSitemap()).toBe(true);
  });

  test("teste grátis vencido sai da vitrine e do sitemap; ao pagar, volta na hora", async () => {
    const shop = await seedListed(8);
    expect(await shop.inDirectory()).toBe(false);
    expect(await shop.inSitemap()).toBe(false);

    await stripeSends(shop.orgId, newSubscription(), "active", "customer.subscription.created");

    expect(await shop.inDirectory()).toBe(true);
    expect(await shop.inSitemap()).toBe(true);
  });

  test("pagamento atrasado dentro dos 7 dias: segue atendendo", async () => {
    const shop = await seedListed(60, paying(3));
    expect(await shop.inDirectory()).toBe(true);
    await expectOpen();
  });

  test("passados os 7 dias sem regularizar: sai da vitrine e bloqueia, mas o dono ainda chega ao pagamento", async () => {
    const shop = await seedListed(60, paying(-1));
    const { portal } = fakeStripeSessions();

    expect(await shop.inDirectory()).toBe(false);
    expect(await shop.inSitemap()).toBe(false);
    await expectBlocked();
    expect((await createBillingPortal())?.data?.url).toBe("https://portal.stripe.test/s");
    expect(portal).toHaveBeenCalledOnce();
  });

  test("regularizou depois do prazo: o Stripe informa ativa e tudo volta", async () => {
    const data = paying(-1);
    const shop = await seedListed(60, data);

    await stripeSends(shop.orgId, data.stripeSubscriptionId, "active");

    expect((await stored(shop.orgId)).gracePeriodEndsAt).toBeNull();
    expect(await shop.inDirectory()).toBe(true);
    await expectOpen();
  });

  test("a carência começa com 7 dias e um novo aviso de atraso não a reinicia", async () => {
    const orgId = await seedOrg(60);
    const subscriptionId = newSubscription();
    await stripeSends(orgId, subscriptionId, "active", "customer.subscription.created");

    await stripeSends(orgId, subscriptionId, "past_due");
    const first = (await stored(orgId)).gracePeriodEndsAt!;
    await stripeSends(orgId, subscriptionId, "past_due");

    expect(first.getTime()).toBeGreaterThan(Date.now() + 6.9 * DAY_MS);
    expect(first.getTime()).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);
    expect((await stored(orgId)).gracePeriodEndsAt).toEqual(first);
  });

  test("aviso de atraso que chega fora de ordem, depois do pagamento, não abre carência", async () => {
    const orgId = await seedOrg(60);
    const subscriptionId = newSubscription();
    await stripeSends(orgId, subscriptionId, "active", "customer.subscription.created");

    await stripeSends(orgId, subscriptionId, "past_due", "customer.subscription.updated", "active");

    const org = await stored(orgId);
    expect(org.subscriptionStatus).toBe("ACTIVE");
    expect(org.gracePeriodEndsAt).toBeNull();
  });
});
