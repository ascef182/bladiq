import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import proxy from "@/proxy";
import nextConfig from "@/next.config";
import { buildCsp } from "@/lib/security-headers";

/**
 * CSP estrita com nonce por request (Strix, verificação de produção
 * 2026-12-08): `script-src 'unsafe-inline'` não protegia contra XSS inline.
 * O proxy gera um nonce novo por request, manda a CSP na resposta e no
 * request (o Next extrai o nonce do header da request e aplica nos próprios
 * scripts) e repassa `x-nonce` para os scripts inline do layout.
 */

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "bladiq.com"));
afterEach(() => vi.unstubAllEnvs());

function directive(csp: string, name: string): string {
  return (
    csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith(`${name} `)) ?? ""
  );
}

function run(path: string, host: string) {
  return proxy(
    new NextRequest(new URL(`http://${host}${path}`), { headers: { host } }),
  );
}

function nonceOf(csp: string): string {
  const match = /'nonce-([^']+)'/.exec(csp);
  expect(match, `CSP sem nonce: ${csp}`).not.toBeNull();
  return match![1];
}

describe("buildCsp", () => {
  test("script-src usa nonce + strict-dynamic e não aceita inline arbitrário", () => {
    const scriptSrc = directive(buildCsp("abc123"), "script-src");

    expect(scriptSrc).toContain("'nonce-abc123'");
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  test("unsafe-eval só existe em desenvolvimento", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(directive(buildCsp("n"), "script-src")).not.toContain(
      "'unsafe-eval'",
    );
    vi.stubEnv("NODE_ENV", "development");
    expect(directive(buildCsp("n"), "script-src")).toContain("'unsafe-eval'");
  });

  test("mantém as demais proteções da política anterior", () => {
    const csp = buildCsp("n");

    for (const expected of [
      "default-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ]) {
      expect(csp).toContain(expected);
    }
    expect(directive(csp, "connect-src")).toContain(
      "https://*.ingest.us.sentry.io",
    );
    expect(directive(csp, "img-src")).toContain("https://res.cloudinary.com");
  });

  test("img-src libera só o host das fotos de perfil do Google, sem curinga", () => {
    const sources = directive(buildCsp("n"), "img-src").split(/\s+/);
    expect(sources).toContain("https://lh3.googleusercontent.com");
    expect(sources).not.toContain("https:");
    expect(sources.some((source) => source.includes("*"))).toBe(false);
  });
});

describe("proxy aplica a CSP com nonce em toda página", () => {
  test.each([
    ["domínio raiz (passa direto)", "/", "bladiq.com"],
    ["página de tenant (rewrite)", "/", "barbearia-x.bladiq.com"],
    ["prefixo reservado no tenant", "/dashboard", "barbearia-x.bladiq.com"],
    ["diretório app.", "/", "app.bladiq.com"],
    ["/t no root (redirect)", "/t/x", "bladiq.com"],
  ])("%s", (_label, path, host) => {
    const response = run(path, host);

    const responseCsp = response.headers.get("content-security-policy") ?? "";
    expect(directive(responseCsp, "script-src")).toContain("'strict-dynamic'");
    const nonce = nonceOf(responseCsp);
    // O Next lê a CSP da *request* para aplicar o nonce nos próprios scripts.
    expect(
      response.headers.get("x-middleware-request-content-security-policy") ??
        responseCsp,
    ).toContain(`'nonce-${nonce}'`);
  });

  test("x-nonce repassado ao app é o mesmo nonce da CSP", () => {
    const response = run("/", "barbearia-x.bladiq.com");

    const nonce = nonceOf(
      response.headers.get("content-security-policy") ?? "",
    );
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
  });

  test("cada request recebe um nonce diferente e imprevisível", () => {
    const nonces = new Set(
      Array.from({ length: 20 }, () =>
        nonceOf(
          run("/", "bladiq.com").headers.get("content-security-policy") ?? "",
        ),
      ),
    );

    expect(nonces.size).toBe(20);
    for (const nonce of nonces)
      expect(Buffer.from(nonce, "base64").length).toBeGreaterThanOrEqual(16);
  });
});

describe("headers estáticos (next.config.ts)", () => {
  async function headersFor(source: string) {
    const rules = (await nextConfig.headers?.()) ?? [];
    return rules.find((rule) => rule.source === source)?.headers ?? [];
  }

  test("X-Powered-By desligado", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  test("COOP same-origin em todas as respostas de produção, e não em dev (HTTP ignora e loga erro)", async () => {
    const coop = { key: "Cross-Origin-Opener-Policy", value: "same-origin" };
    expect(await headersFor("/:path*")).not.toContainEqual(coop);

    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const { default: productionConfig } = await import("@/next.config");
    const rules = (await productionConfig.headers?.()) ?? [];

    expect(rules.find((r) => r.source === "/:path*")?.headers).toContainEqual(
      coop,
    );
  });

  test("CORP same-site nas rotas de API", async () => {
    expect(await headersFor("/api/:path*")).toContainEqual({
      key: "Cross-Origin-Resource-Policy",
      value: "same-site",
    });
  });

  test("next.config não define CSP estática (ela vem do proxy, com nonce)", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const csps = rules
      .flatMap((r) => r.headers)
      .filter((h) => h.key.toLowerCase() === "content-security-policy");

    // Uma segunda CSP estática seria aplicada junto com a do proxy.
    expect(csps).toEqual([]);
  });
});
