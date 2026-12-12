import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { PLATFORM_FEE_RATE } from "@/lib/billing/plan-limits";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

/**
 * A taxa sobre pagamentos online é cobrada no checkout; todo texto que fala de
 * comissão ou de recebimento precisa informar o mesmo número.
 */
const percent = (locale: string) =>
  `${(PLATFORM_FEE_RATE * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%`;

const claims = (messages: typeof pt) => [
  messages.pricing.subtitle,
  messages.pricing.founderStackPrice,
  messages.pricing.featureNoCommission,
  messages.landing.trust.commissionBadge,
  messages.dashboard.billing.customerPaymentsDesc,
];

describe("taxa da plataforma sobre pagamentos online", () => {
  test.each([
    ["pt-BR", pt],
    ["en-US", en],
  ] as const)(
    "todo texto sobre comissão informa a taxa (%s)",
    (locale, messages) => {
      for (const claim of claims(messages as typeof pt)) {
        expect(claim).toContain(percent(locale));
      }
    },
  );

  test("nenhum texto promete 0% de comissão", () => {
    for (const messages of [pt, en]) {
      expect(JSON.stringify(messages)).not.toMatch(/(^|[^\d.,])0% /);
    }
  });

  test("os termos publicados informam a taxa nos dois idiomas", () => {
    const terms = readFileSync("app/(marketing)/terms/page.tsx", "utf8");
    expect(terms).toContain(percent("pt-BR"));
    expect(terms).toContain(percent("en-US"));
  });

  test("o checkout cobra a mesma constante, sem número solto", () => {
    const action = readFileSync(
      "app/_actions/create-booking-payment-checkout.ts",
      "utf8",
    );
    expect(action).toContain("amount * PLATFORM_FEE_RATE");
    expect(action).not.toContain("0.024");
  });
});
