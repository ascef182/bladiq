import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, test, vi } from "vitest";

/**
 * Com as chaves do Turnstile configuradas, cadastro, login e "esqueci a senha"
 * exigem o desafio. Sem as chaves, nada muda (o app continua funcionando).
 */

afterAll(() => {
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  vi.resetModules();
});

async function loadAuth(enabled: boolean) {
  vi.resetModules();
  if (enabled) {
    process.env.TURNSTILE_SECRET_KEY = "segredo";
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site";
  } else {
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  }
  return (await import("@/lib/auth")).auth;
}

const signUp = (auth: Awaited<ReturnType<typeof loadAuth>>) =>
  auth.handler(
    new Request(`${process.env.BETTER_AUTH_URL ?? "http://localhost:3000"}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: process.env.BETTER_AUTH_URL ?? "http://localhost:3000" },
      body: JSON.stringify({
        email: `captcha-${randomUUID()}@example.com`,
        password: "Senha-Forte-de-Teste-2026!",
        name: "Teste",
      }),
    }),
  );

describe("captcha no Better Auth", () => {
  test("ligado: cadastro sem o desafio é recusado", async () => {
    const response = await signUp(await loadAuth(true));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  test("desligado: cadastro segue normal", async () => {
    const response = await signUp(await loadAuth(false));
    expect(response.status).toBe(200);
  });
});
