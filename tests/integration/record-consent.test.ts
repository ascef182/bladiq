import { describe, expect, test, vi } from "vitest";

/**
 * O Safari apaga em 7 dias cookie gravado por JavaScript. O servidor regrava o
 * aceite para ele durar o ano inteiro e o aviso não voltar toda semana.
 */

const mocks = vi.hoisted(() => ({ set: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ set: mocks.set }),
}));
import { recordConsent } from "@/app/_actions/record-consent";

process.env.NEXT_PUBLIC_ROOT_DOMAIN = "lvh.me:3000";

describe("recordConsent", () => {
  test("grava o cookie de aceite por um ano, no domínio raiz e sem porta", async () => {
    await recordConsent({ type: "cookies", version: "1" });

    expect(mocks.set).toHaveBeenCalledWith(
      "bladiq-cookie-consent",
      "1",
      expect.objectContaining({
        domain: "lvh.me",
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
        sameSite: "lax",
      }),
    );
  });
});
