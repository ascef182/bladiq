import { describe, expect, test } from "vitest";
import { buildConnectedAccountParams } from "@/lib/billing/connected-account";

describe("conta Stripe do estabelecimento", () => {
  test("deixa saldo negativo, tarifas e verificação com a Stripe, com painel Express", () => {
    const params = buildConnectedAccountParams({ country: "BR", organizationId: "org_1" });

    expect(params.controller).toEqual({
      losses: { payments: "stripe" },
      fees: { payer: "account" },
      requirement_collection: "stripe",
      stripe_dashboard: { type: "express" },
    });
    // `type` é o formato antigo, que deixaria o prejuízo com a plataforma; a
    // API recusa os dois juntos.
    expect(params.type).toBeUndefined();
    expect(params.metadata).toEqual({ organizationId: "org_1" });
  });

  test("pede Pix só para contas do Brasil", () => {
    expect(buildConnectedAccountParams({ country: "BR", organizationId: "o" }).capabilities?.pix_payments).toEqual({
      requested: true,
    });
    expect(
      buildConnectedAccountParams({ country: "PT", organizationId: "o" }).capabilities?.pix_payments,
    ).toBeUndefined();
  });
});
