import { describe, expect, test } from "vitest";
import { PLAN_LIMITS, PLATFORM_FEE_RATE } from "@/lib/billing/plan-limits";
import {
  estimatePlatformFee,
  summarizeOrganizations,
  type OrganizationMetricsRow,
} from "@/lib/services/platform-metrics";

const NOW = new Date("2026-12-11T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function row(
  overrides: Partial<OrganizationMetricsRow> = {},
): OrganizationMetricsRow {
  return {
    subscriptionStatus: "TRIALING",
    subscriptionPlan: null,
    cancelAtPeriodEnd: false,
    trialEndsAt: new Date(NOW.getTime() + 10 * DAY),
    createdAt: new Date(NOW.getTime() - 60 * DAY),
    stripeConnectAccountId: null,
    chargesEnabled: false,
    bookingsCount: 0,
    ...overrides,
  };
}

describe("summarizeOrganizations", () => {
  test("sem negócios, tudo zerado e sem divisão por zero", () => {
    const summary = summarizeOrganizations([], NOW);
    expect(summary.totalOrganizations).toBe(0);
    expect(summary.subscriptions).toMatchObject({
      trialing: 0,
      active: 0,
      pastDue: 0,
      canceled: 0,
    });
    expect(summary.mrrInCents).toBe(0);
    expect(summary.connect).toEqual({
      connected: 0,
      chargesEnabled: 0,
      pendingSetup: 0,
      notConnected: 0,
    });
  });

  test("conta cada situação de assinatura separadamente", () => {
    const summary = summarizeOrganizations(
      [
        row({ subscriptionStatus: "TRIALING" }),
        row({ subscriptionStatus: "ACTIVE", subscriptionPlan: "SOLO" }),
        row({ subscriptionStatus: "ACTIVE", subscriptionPlan: "EQUIPE" }),
        row({ subscriptionStatus: "PAST_DUE", subscriptionPlan: "BARBEARIA" }),
        row({ subscriptionStatus: "CANCELED", subscriptionPlan: "SOLO" }),
      ],
      NOW,
    );
    expect(summary.totalOrganizations).toBe(5);
    expect(summary.subscriptions).toMatchObject({
      trialing: 1,
      active: 2,
      pastDue: 1,
      canceled: 1,
    });
    expect(summary.subscriptions.activeByPlan).toEqual({ SOLO: 1, EQUIPE: 1 });
  });

  test("receita recorrente estimada soma só os ativos; em atraso fica em risco, cancelado e teste não contam", () => {
    const summary = summarizeOrganizations(
      [
        row({ subscriptionStatus: "ACTIVE", subscriptionPlan: "SOLO" }),
        row({ subscriptionStatus: "ACTIVE", subscriptionPlan: "EQUIPE" }),
        row({ subscriptionStatus: "PAST_DUE", subscriptionPlan: "BARBEARIA" }),
        row({ subscriptionStatus: "CANCELED", subscriptionPlan: "PRO" }),
        row({ subscriptionStatus: "TRIALING", subscriptionPlan: null }),
      ],
      NOW,
    );
    expect(summary.mrrInCents).toBe(
      PLAN_LIMITS.SOLO.priceInCents + PLAN_LIMITS.EQUIPE.priceInCents,
    );
    expect(summary.mrrAtRiskInCents).toBe(PLAN_LIMITS.BARBEARIA.priceInCents);
  });

  test("assinatura ativa sem plano não soma receita nem quebra", () => {
    const summary = summarizeOrganizations(
      [row({ subscriptionStatus: "ACTIVE", subscriptionPlan: null })],
      NOW,
    );
    expect(summary.subscriptions.active).toBe(1);
    expect(summary.mrrInCents).toBe(0);
  });

  test("cancelando ao fim do período só conta quem ainda está ativo", () => {
    const summary = summarizeOrganizations(
      [
        row({
          subscriptionStatus: "ACTIVE",
          subscriptionPlan: "SOLO",
          cancelAtPeriodEnd: true,
        }),
        row({
          subscriptionStatus: "CANCELED",
          subscriptionPlan: "SOLO",
          cancelAtPeriodEnd: true,
        }),
        row({
          subscriptionStatus: "ACTIVE",
          subscriptionPlan: "SOLO",
          cancelAtPeriodEnd: false,
        }),
      ],
      NOW,
    );
    expect(summary.subscriptions.cancelingAtPeriodEnd).toBe(1);
  });

  test("teste acabando em 7 dias: ignora quem já expirou e quem tem mais tempo", () => {
    const summary = summarizeOrganizations(
      [
        row({ trialEndsAt: new Date(NOW.getTime() + 3 * DAY) }),
        row({ trialEndsAt: new Date(NOW.getTime() + 7 * DAY) }),
        row({ trialEndsAt: new Date(NOW.getTime() + 8 * DAY) }),
        row({ trialEndsAt: new Date(NOW.getTime() - 1 * DAY) }),
        row({ trialEndsAt: null }),
        row({
          subscriptionStatus: "ACTIVE",
          subscriptionPlan: "SOLO",
          trialEndsAt: new Date(NOW.getTime() + 2 * DAY),
        }),
      ],
      NOW,
    );
    expect(summary.subscriptions.trialEndingSoon).toBe(2);
  });

  test("crescimento: novos nos últimos 7 e 30 dias", () => {
    const summary = summarizeOrganizations(
      [
        row({ createdAt: new Date(NOW.getTime() - 1 * DAY) }),
        row({ createdAt: new Date(NOW.getTime() - 7 * DAY + 1000) }),
        row({ createdAt: new Date(NOW.getTime() - 20 * DAY) }),
        row({ createdAt: new Date(NOW.getTime() - 90 * DAY) }),
      ],
      NOW,
    );
    expect(summary.growth).toEqual({ newLast7Days: 2, newLast30Days: 3 });
  });

  test("repasse pelo app: conectado, cobrança liberada, cadastro pendente e sem conta", () => {
    const summary = summarizeOrganizations(
      [
        row({ stripeConnectAccountId: "acct_a", chargesEnabled: true }),
        row({ stripeConnectAccountId: "acct_b", chargesEnabled: true }),
        row({ stripeConnectAccountId: "acct_c", chargesEnabled: false }),
        row({ stripeConnectAccountId: null }),
      ],
      NOW,
    );
    expect(summary.connect).toEqual({
      connected: 3,
      chargesEnabled: 2,
      pendingSetup: 1,
      notConnected: 1,
    });
  });

  test("uso: negócios sem nenhuma reserva", () => {
    const summary = summarizeOrganizations(
      [
        row({ bookingsCount: 0 }),
        row({ bookingsCount: 3 }),
        row({ bookingsCount: 0 }),
      ],
      NOW,
    );
    expect(summary.usage.organizationsWithoutBookings).toBe(2);
  });

  test("o resumo nunca carrega identificador de conta do Stripe nem dado de pessoa", () => {
    const summary = summarizeOrganizations(
      [row({ stripeConnectAccountId: "acct_segredo", chargesEnabled: true })],
      NOW,
    );
    expect(JSON.stringify(summary)).not.toContain("acct_segredo");
  });
});

describe("estimatePlatformFee", () => {
  test("aplica a taxa da plataforma sobre o volume pago online, arredondando em centavos", () => {
    expect(estimatePlatformFee(100_000)).toBe(
      Math.round(100_000 * PLATFORM_FEE_RATE),
    );
    expect(estimatePlatformFee(0)).toBe(0);
  });

  test("volume negativo (reembolso maior que o recebido) não gera taxa negativa", () => {
    expect(estimatePlatformFee(-500)).toBe(0);
  });
});
