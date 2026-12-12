import { PLAN_LIMITS, PLATFORM_FEE_RATE } from "@/lib/billing/plan-limits";
import type {
  SubscriptionPlan,
  SubscriptionStatus,
} from "@/generated/prisma/client";

/**
 * Métricas agregadas do painel do super admin. Funções puras: recebem linhas
 * já lidas do banco e devolvem só números (nunca e-mail, nome de pessoa nem
 * identificador de conta do Stripe).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_ENDING_SOON_DAYS = 7;

export type OrganizationMetricsRow = {
  subscriptionStatus: SubscriptionStatus;
  subscriptionPlan: SubscriptionPlan | null;
  cancelAtPeriodEnd: boolean;
  trialEndsAt: Date | null;
  createdAt: Date;
  stripeConnectAccountId: string | null;
  chargesEnabled: boolean;
  bookingsCount: number;
};

export type PlatformSummary = {
  totalOrganizations: number;
  subscriptions: {
    trialing: number;
    active: number;
    pastDue: number;
    canceled: number;
    cancelingAtPeriodEnd: number;
    trialEndingSoon: number;
    activeByPlan: Partial<Record<SubscriptionPlan, number>>;
  };
  /** Receita recorrente mensal estimada: assinaturas ativas × preço do plano. */
  mrrInCents: number;
  /** Receita mensal de quem está em atraso (pode ser perdida). */
  mrrAtRiskInCents: number;
  growth: { newLast7Days: number; newLast30Days: number };
  connect: {
    connected: number;
    chargesEnabled: number;
    pendingSetup: number;
    notConnected: number;
  };
  usage: { organizationsWithoutBookings: number };
};

function planPrice(plan: SubscriptionPlan | null): number {
  return plan ? PLAN_LIMITS[plan].priceInCents : 0;
}

export function summarizeOrganizations(
  rows: readonly OrganizationMetricsRow[],
  now: Date,
): PlatformSummary {
  const nowMs = now.getTime();
  const trialLimitMs = nowMs + TRIAL_ENDING_SOON_DAYS * DAY_MS;
  const activeByPlan: Partial<Record<SubscriptionPlan, number>> = {};

  let trialing = 0;
  let active = 0;
  let pastDue = 0;
  let canceled = 0;
  let cancelingAtPeriodEnd = 0;
  let trialEndingSoon = 0;
  let mrrInCents = 0;
  let mrrAtRiskInCents = 0;
  let newLast7Days = 0;
  let newLast30Days = 0;
  let connected = 0;
  let chargesEnabled = 0;
  let organizationsWithoutBookings = 0;

  for (const row of rows) {
    if (row.subscriptionStatus === "TRIALING") {
      trialing += 1;
      const endsAt = row.trialEndsAt?.getTime();
      if (endsAt !== undefined && endsAt >= nowMs && endsAt <= trialLimitMs)
        trialEndingSoon += 1;
    } else if (row.subscriptionStatus === "ACTIVE") {
      active += 1;
      mrrInCents += planPrice(row.subscriptionPlan);
      if (row.subscriptionPlan)
        activeByPlan[row.subscriptionPlan] =
          (activeByPlan[row.subscriptionPlan] ?? 0) + 1;
      if (row.cancelAtPeriodEnd) cancelingAtPeriodEnd += 1;
    } else if (row.subscriptionStatus === "PAST_DUE") {
      pastDue += 1;
      mrrAtRiskInCents += planPrice(row.subscriptionPlan);
    } else if (row.subscriptionStatus === "CANCELED") {
      canceled += 1;
    }

    const ageMs = nowMs - row.createdAt.getTime();
    if (ageMs >= 0 && ageMs < 7 * DAY_MS) newLast7Days += 1;
    if (ageMs >= 0 && ageMs < 30 * DAY_MS) newLast30Days += 1;

    if (row.stripeConnectAccountId) {
      connected += 1;
      if (row.chargesEnabled) chargesEnabled += 1;
    }
    if (row.bookingsCount === 0) organizationsWithoutBookings += 1;
  }

  return {
    totalOrganizations: rows.length,
    subscriptions: {
      trialing,
      active,
      pastDue,
      canceled,
      cancelingAtPeriodEnd,
      trialEndingSoon,
      activeByPlan,
    },
    mrrInCents,
    mrrAtRiskInCents,
    growth: { newLast7Days, newLast30Days },
    connect: {
      connected,
      chargesEnabled,
      pendingSetup: connected - chargesEnabled,
      notConnected: rows.length - connected,
    },
    usage: { organizationsWithoutBookings },
  };
}

/** Taxa da plataforma estimada sobre o volume líquido pago online (nunca negativa). */
export function estimatePlatformFee(netOnlineVolumeInCents: number): number {
  if (netOnlineVolumeInCents <= 0) return 0;
  return Math.round(netOnlineVolumeInCents * PLATFORM_FEE_RATE);
}
