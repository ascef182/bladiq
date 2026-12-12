import { describe, expect, test } from "vitest";
import { resolveSafeReturnUrl } from "@/lib/auth/safe-return";

const OPTIONS = { rootDomain: "bladiq.com", protocol: "https:" } as const;
const FALLBACK = "/account";
const resolve = (raw: string | null | undefined) => resolveSafeReturnUrl(raw, FALLBACK, OPTIONS);

describe("resolveSafeReturnUrl", () => {
  test("aceita a página de um negócio e o app de descoberta", () => {
    expect(resolve("https://barbearia-demo.bladiq.com/")).toBe("https://barbearia-demo.bladiq.com/");
    expect(resolve("https://barbearia-demo.bladiq.com/account/bookings?x=1")).toBe(
      "https://barbearia-demo.bladiq.com/account/bookings?x=1",
    );
    expect(resolve("https://app.bladiq.com/account")).toBe("https://app.bladiq.com/account");
  });

  test("aceita o domínio raiz e caminhos relativos", () => {
    expect(resolve("https://bladiq.com/dashboard")).toBe("https://bladiq.com/dashboard");
    expect(resolve("/account/bookings")).toBe("/account/bookings");
  });

  test.each([
    ["domínio de fora", "https://evil.com/"],
    ["domínio que apenas termina igual", "https://evilbladiq.com/"],
    ["nosso domínio dentro de um domínio de fora", "https://bladiq.com.evil.com/"],
    ["usuário na URL esconde o destino", "https://bladiq.com@evil.com/"],
    ["usuário e senha na URL", "https://user:pass@barbearia.bladiq.com/"],
    ["protocolo javascript", "javascript:alert(1)"],
    ["protocolo data", "data:text/html,<script>alert(1)</script>"],
    ["protocolo http quando o site é https", "http://barbearia.bladiq.com/"],
    ["relativo de protocolo", "//evil.com/"],
    ["barra invertida", "/\\evil.com"],
    ["barra invertida dupla", "\\\\evil.com"],
    ["tabulação escondida", "/\t/evil.com"],
    ["quebra de linha", "https://barbearia.bladiq.com/\r\nSet-Cookie: a=b"],
    ["texto sem URL", "evil.com"],
    ["vazio", ""],
    ["muito longo", `https://barbearia.bladiq.com/${"a".repeat(3000)}`],
  ])("recusa %s", (_nome, entrada) => {
    expect(resolve(entrada)).toBe(FALLBACK);
  });

  test("usa o destino padrão quando não há endereço", () => {
    expect(resolve(null)).toBe(FALLBACK);
    expect(resolve(undefined)).toBe(FALLBACK);
  });

  test("com porta (ambiente local) só aceita a mesma porta", () => {
    const local = { rootDomain: "lvh.me:3000", protocol: "http:" } as const;
    expect(resolveSafeReturnUrl("http://salao.lvh.me:3000/", FALLBACK, local)).toBe("http://salao.lvh.me:3000/");
    expect(resolveSafeReturnUrl("http://salao.lvh.me:9999/", FALLBACK, local)).toBe(FALLBACK);
    expect(resolveSafeReturnUrl("http://salao.lvh.me/", FALLBACK, local)).toBe(FALLBACK);
  });
});
