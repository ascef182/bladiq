import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * BLQ-SEC-003 — reivindicar uma assinatura paga (sessionId do Checkout) exige
 * e-mail VERIFICADO. A igualdade de e-mail sozinha não autoriza o claim:
 * quem cadastra o e-mail da vítima sem verificá-lo não pode tomar a
 * assinatura. Roda a action real (createOrganization -> authActionClient);
 * só sessão, headers, Stripe e a criação da organização são simulados.
 */

const state = vi.hoisted(() => ({
  session: null as null | {
    user: Record<string, unknown>;
    session: Record<string, unknown>;
  },
  claim: null as null | Record<string, unknown>,
  alreadyClaimedBy: null as null | { id: string },
  retrieveCalls: [] as string[],
  createOrganizationCalls: 0,
}));

const REACHED_CREATE = "REACHED_CREATE_ORGANIZATION";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "app.localhost" }),
}));
vi.mock("@/lib/auth", async () => {
  const { APIError } = await import("better-auth");
  return {
    auth: {
      api: {
        getSession: async () => state.session,
        // Chegar aqui = todas as guardas do claim passaram.
        createOrganization: async () => {
          state.createOrganizationCalls += 1;
          throw new APIError("BAD_REQUEST", { message: REACHED_CREATE });
        },
      },
    },
  };
});
vi.mock("@/lib/services/subscription-claim-service", () => ({
  retrieveClaimableCheckoutSession: async (sessionId: string) => {
    state.retrieveCalls.push(sessionId);
    return state.claim;
  },
}));
vi.mock("@/lib/services/organization-service", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/services/organization-service")
  >()),
  getOrganizationByStripeSubscriptionId: async () => state.alreadyClaimedBy,
}));
// O usuário deste teste é fictício; a checagem de "usuário existe no banco"
// tem teste próprio (tests/integration/session-user-exists.test.ts).
vi.mock("@/lib/services/session-user-service", () => ({
  userExists: async () => true,
}));
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: async () => "203.0.113.7",
  hashIpAddress: () => "hash",
  checkRateLimit: async () => ({ allowed: true, remaining: 1 }),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: () => undefined }));

import { createOrganization } from "@/app/_actions/create-organization";
import { ONBOARDING_CATEGORIES } from "@/lib/business-categories";

const PAID_EMAIL = "dona@example.com";

function sessionFor(user: Record<string, unknown>) {
  state.session = {
    user: { id: "user-1", name: "Dona", email: PAID_EMAIL, ...user },
    session: { id: "session-1", userId: "user-1" },
  };
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    name: "Barbearia da Dona",
    category: ONBOARDING_CATEGORIES[0],
    slug: "barbearia-da-dona",
    addressLine1: "Rua Teste 1",
    postalCode: "01000-000",
    city: "São Paulo",
    legalName: "Barbearia da Dona LTDA",
    country: "DE",
    dpaAccepted: true as const,
    sessionId: "cs_test_claim",
    ...overrides,
  };
}

beforeEach(() => {
  state.session = null;
  state.claim = {
    email: PAID_EMAIL,
    plan: "SOLO",
    stripeCustomerId: "cus_test",
    stripeSubscriptionId: "sub_test",
    subscriptionStatus: "ACTIVE",
    currentPeriodEnd: new Date(Date.now() + 86_400_000),
    trialEndsAt: null,
  };
  state.alreadyClaimedBy = null;
  state.retrieveCalls = [];
  state.createOrganizationCalls = 0;
});

describe("claim de assinatura exige e-mail verificado", () => {
  test("e-mail IGUAL ao do pagamento, mas NÃO verificado: recusado, sem consultar o Stripe nem criar organização", async () => {
    sessionFor({ emailVerified: false });

    const result = await createOrganization(input());

    expect(result.serverError).toMatch(/Confirme seu e-mail/);
    expect(state.retrieveCalls).toEqual([]);
    expect(state.createOrganizationCalls).toBe(0);
  });

  test("e-mail diferente e não verificado: continua recusado pela verificação, antes de qualquer comparação", async () => {
    sessionFor({ email: "outra@example.com", emailVerified: false });

    const result = await createOrganization(input());

    expect(result.serverError).toMatch(/Confirme seu e-mail/);
    expect(state.createOrganizationCalls).toBe(0);
  });

  test.each([undefined, null, "true", 1])(
    "emailVerified=%s não conta como verificado (comparação estrita)",
    async (value) => {
      sessionFor({ emailVerified: value });

      const result = await createOrganization(input());

      expect(result.serverError).toMatch(/Confirme seu e-mail/);
      expect(state.createOrganizationCalls).toBe(0);
    },
  );

  test("e-mail verificado e igual ao do pagamento: o claim segue até criar a organização", async () => {
    sessionFor({ emailVerified: true });

    const result = await createOrganization(input());

    expect(state.retrieveCalls).toEqual(["cs_test_claim"]);
    expect(state.createOrganizationCalls).toBe(1);
    expect(result.serverError).toBe(REACHED_CREATE);
  });

  test("verificado, mas com e-mail diferente do pago: recusado", async () => {
    sessionFor({ email: "outra@example.com", emailVerified: true });

    const result = await createOrganization(input());

    expect(result.serverError).toMatch(/outro e-mail/);
    expect(state.createOrganizationCalls).toBe(0);
  });

  test("verificado, assinatura já vinculada a uma organização: recusado (idempotência preservada)", async () => {
    sessionFor({ emailVerified: true });
    state.alreadyClaimedBy = { id: "org-existente" };

    const result = await createOrganization(input());

    expect(result.serverError).toMatch(/já está vinculada/);
    expect(state.createOrganizationCalls).toBe(0);
  });

  test("sessão de pagamento inválida (verificado): recusado", async () => {
    sessionFor({ emailVerified: true });
    state.claim = null;

    const result = await createOrganization(input());

    expect(result.serverError).toMatch(/inválida ou expirada/);
    expect(state.createOrganizationCalls).toBe(0);
  });

  test("cadastro grátis (sem sessionId) não é afetado pela regra do claim", async () => {
    sessionFor({ emailVerified: false });

    const result = await createOrganization(input({ sessionId: undefined }));

    expect(state.retrieveCalls).toEqual([]);
    expect(state.createOrganizationCalls).toBe(1);
    expect(result.serverError).toBe(REACHED_CREATE);
  });

  test("sem sessão: Unauthorized, nada é consultado", async () => {
    state.session = null;

    const result = await createOrganization(input());

    expect(result.serverError).toBeTruthy();
    expect(state.retrieveCalls).toEqual([]);
    expect(state.createOrganizationCalls).toBe(0);
  });
});
