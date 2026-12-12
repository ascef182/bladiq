import { afterEach, describe, expect, test, vi } from "vitest";
import { isTurnstileEnabled, verifyTurnstileToken } from "@/lib/turnstile";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
});

function enable() {
  process.env.TURNSTILE_SECRET_KEY = "segredo";
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site";
}

describe("Turnstile", () => {
  test("desligado sem as duas chaves: não bloqueia ninguém", async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site";

    expect(isTurnstileEnabled()).toBe(false);
    expect(await verifyTurnstileToken(undefined, "1.1.1.1")).toBe(true);
  });

  test("ligado: sem token é recusado sem nem consultar a Cloudflare", async () => {
    enable();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    expect(await verifyTurnstileToken("", "1.1.1.1")).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("ligado: aceita só o que a Cloudflare confirma", async () => {
    enable();
    const fetchSpy = vi.fn(async () => Response.json({ success: true }));
    vi.stubGlobal("fetch", fetchSpy);

    expect(await verifyTurnstileToken("tok", "1.1.1.1")).toBe(true);
    const body = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams;
    expect(body.get("secret")).toBe("segredo");
    expect(body.get("response")).toBe("tok");
  });

  test("ligado: resposta negativa ou Cloudflare fora do ar recusam (falha fechada)", async () => {
    enable();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: false })));
    expect(await verifyTurnstileToken("tok", "1.1.1.1")).toBe(false);

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("rede"); }));
    expect(await verifyTurnstileToken("tok", "1.1.1.1")).toBe(false);
  });
});
