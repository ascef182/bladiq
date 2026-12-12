import type Stripe from "stripe";

/**
 * Parâmetros da conta Stripe de um estabelecimento. Têm de bater com o perfil
 * da plataforma no Stripe (Configurações > Connect > Perfil da plataforma):
 * saldo negativo e tarifas com a Stripe, painel Express, cadastro na página
 * da Stripe. O antigo `type: "express"` deixava o prejuízo com a plataforma.
 */
export function buildConnectedAccountParams({
  country,
  organizationId,
}: {
  country: string;
  organizationId: string;
}): Stripe.AccountCreateParams {
  return {
    controller: {
      losses: { payments: "stripe" },
      // A tarifa de processamento sai da conta do estabelecimento; a taxa do
      // Bladiq (application_fee_amount) é cobrada à parte.
      fees: { payer: "account" },
      requirement_collection: "stripe",
      stripe_dashboard: { type: "express" },
    },
    country,
    capabilities: {
      card_payments: { requested: true },
      transfers: { requested: true },
      // Pix só existe pra contas BR; pedir pra outros países é rejeitado pela
      // Stripe. No painel Express é a plataforma que solicita a capability.
      ...(country === "BR" ? { pix_payments: { requested: true } } : {}),
    },
    metadata: { organizationId },
  };
}
