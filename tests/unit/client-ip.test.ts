import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("ioredis", () => ({
  default: class {
    on() {
      return this;
    }
  },
}));

import { getIpFromRequest, normalizeIpForRateLimit } from "@/lib/rate-limit";

/**
 * Leitura do IP do cliente para rate limit: o cabeçalho que vale é o escolhido
 * por TRUSTED_PROXY_IP_HEADER, o valor é sempre validado como IP e o primeiro
 * valor de uma cadeia X-Forwarded-For NUNCA é aceito só por ser o primeiro.
 */

function ipFrom(
  headers: Record<string, string>,
  trusted: string | undefined,
  nodeEnv = "production",
) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  if (trusted === undefined) vi.stubEnv("TRUSTED_PROXY_IP_HEADER", "");
  else vi.stubEnv("TRUSTED_PROXY_IP_HEADER", trusted);
  return getIpFromRequest(new Request("http://x.test/", { headers }));
}

afterEach(() => vi.unstubAllEnvs());

describe("modo x-forwarded-for (borda que sobrescreve, como a Vercel)", () => {
  test("valor único: é o IP do cliente", () => {
    expect(
      ipFrom({ "x-forwarded-for": "203.0.113.9" }, "x-forwarded-for"),
    ).toBe("203.0.113.9");
  });

  test("cadeia com texto do cliente à esquerda: vale o último valor, não o primeiro", () => {
    expect(
      ipFrom(
        { "x-forwarded-for": "6.6.6.6, 198.51.100.4, 203.0.113.9" },
        "x-forwarded-for",
      ),
    ).toBe("203.0.113.9");
  });

  test("falsificar o primeiro valor não troca o balde de quem o proxy anexou", () => {
    const attacker = (spoof: string) =>
      ipFrom({ "x-forwarded-for": `${spoof}, 203.0.113.9` }, "x-forwarded-for");
    expect(new Set(["1.1.1.1", "2.2.2.2", "9.9.9.9"].map(attacker))).toEqual(
      new Set(["203.0.113.9"]),
    );
  });

  test.each([
    "not-an-ip",
    "999.1.1.1",
    "1.1.1.1:8080",
    "<script>",
    "",
    "1.1.1",
  ])("valor que não é IP (%j) vira unknown", (value) => {
    expect(ipFrom({ "x-forwarded-for": value }, "x-forwarded-for")).toBe(
      "unknown",
    );
  });

  test("cabeçalho ausente vira unknown, sem cair em outro cabeçalho do cliente", () => {
    expect(ipFrom({ "x-real-ip": "198.51.100.1" }, "x-forwarded-for")).toBe(
      "unknown",
    );
  });

  test("aceita IPv6", () => {
    expect(
      ipFrom({ "x-forwarded-for": "2001:db8::1" }, "x-forwarded-for"),
    ).toBe("2001:db8::1");
  });
});

describe("outros modos ignoram cabeçalhos que o cliente pode escrever", () => {
  test("cf-connecting-ip: só ele conta, X-Forwarded-For forjado é ignorado", () => {
    expect(
      ipFrom(
        {
          "cf-connecting-ip": "203.0.113.9",
          "x-forwarded-for": "6.6.6.6",
          "x-real-ip": "7.7.7.7",
        },
        "cf-connecting-ip",
      ),
    ).toBe("203.0.113.9");
    expect(ipFrom({ "x-forwarded-for": "6.6.6.6" }, "cf-connecting-ip")).toBe(
      "unknown",
    );
  });

  test("x-real-ip: só ele conta", () => {
    expect(
      ipFrom(
        { "x-real-ip": "203.0.113.9", "x-forwarded-for": "6.6.6.6" },
        "x-real-ip",
      ),
    ).toBe("203.0.113.9");
    expect(ipFrom({ "x-forwarded-for": "6.6.6.6" }, "x-real-ip")).toBe(
      "unknown",
    );
  });

  test("valor inválido no cabeçalho confiável vira unknown", () => {
    expect(ipFrom({ "cf-connecting-ip": "lixo" }, "cf-connecting-ip")).toBe(
      "unknown",
    );
    expect(ipFrom({ "x-real-ip": "lixo" }, "x-real-ip")).toBe("unknown");
  });
});

describe("produção e desenvolvimento", () => {
  test("produção sem cabeçalho configurado: unknown, nunca confia no que o cliente mandar", () => {
    expect(
      ipFrom(
        { "x-forwarded-for": "6.6.6.6", "x-real-ip": "7.7.7.7" },
        undefined,
        "production",
      ),
    ).toBe("unknown");
  });

  test("desenvolvimento sem cabeçalho configurado: usa o que vier (não há proxy), mas só se for IP", () => {
    expect(
      ipFrom({ "x-forwarded-for": "198.51.100.8" }, undefined, "development"),
    ).toBe("198.51.100.8");
    expect(
      ipFrom({ "x-real-ip": "198.51.100.9" }, undefined, "development"),
    ).toBe("198.51.100.9");
    expect(
      ipFrom({ "x-forwarded-for": "lixo" }, undefined, "development"),
    ).toBe("unknown");
    expect(ipFrom({}, undefined, "development")).toBe("unknown");
  });
});

describe("chave de rate limit (normalizeIpForRateLimit)", () => {
  test("IPv4 não muda", () => {
    expect(normalizeIpForRateLimit("203.0.113.9")).toBe("203.0.113.9");
  });

  test("IPv6 do mesmo /64 cai no mesmo balde (rotação de endereço não ganha limite novo)", () => {
    const buckets = new Set(
      [
        "2001:db8:aaaa:bbbb::1",
        "2001:db8:aaaa:bbbb:1:2:3:4",
        "2001:DB8:AAAA:BBBB:ffff:ffff:ffff:ffff",
      ].map(normalizeIpForRateLimit),
    );
    expect(buckets.size).toBe(1);
  });

  test("IPv6 de /64 diferentes ficam em baldes diferentes", () => {
    expect(normalizeIpForRateLimit("2001:db8:aaaa:1::1")).not.toBe(
      normalizeIpForRateLimit("2001:db8:aaaa:2::1"),
    );
  });

  test("IPv4 embutido em IPv6 volta a ser IPv4", () => {
    expect(normalizeIpForRateLimit("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIpForRateLimit("::ffff:cb00:7109")).toBe("203.0.113.9");
  });

  test("unknown e lixo continuam unknown", () => {
    expect(normalizeIpForRateLimit("unknown")).toBe("unknown");
    expect(normalizeIpForRateLimit("lixo")).toBe("unknown");
  });
});
