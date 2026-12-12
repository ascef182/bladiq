import { randomUUID, createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { prisma } from "@/lib/prisma";

/**
 * Quem entra com Google também precisa passar pelo 2FA. O plugin do Better Auth
 * só faz o desafio nos logins por senha; aqui o retorno do Google é exercitado
 * de verdade, com apenas a troca de código no servidor do Google simulada.
 */

const email = `google-2fa-${randomUUID()}@example.com`;
const googleId = randomUUID();
const userId = randomUUID();
let auth: (typeof import("@/lib/auth"))["auth"];
let base = "";

function cookieHeaderFrom(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((raw) => raw.split(";")[0])
    .join("; ");
}

// Mesmo algoritmo usado por @better-auth/utils/otp (HOTP RFC 4226, SHA-1,
// contador = floor(epoch / period)) — replicado aqui só pra gerar o código
// esperado a partir do secret devolvido no totpURI, sem depender de import
// de subpath que não é dependência direta deste projeto.
function totpFromUri(totpURI: string): string {
  const secretParam = new URL(totpURI).searchParams.get("secret");
  if (!secretParam) throw new Error("totpURI sem parâmetro secret");
  const secretBytes = base32Decode(secretParam);
  const period = 30;
  const digits = 6;
  const counter = Math.floor(Date.now() / 1000 / period);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", secretBytes).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const truncated =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (truncated % 10 ** digits).toString().padStart(digits, "0");
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(input: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of input.replace(/=+$/, "").toUpperCase()) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function fakeIdToken() {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: "https://accounts.google.com",
    aud: "test-client-id",
    sub: googleId,
    email,
    email_verified: true,
    name: "Dono Google",
    iat: now,
    exp: now + 3600,
  })}.assinatura`;
}

async function loginWithGoogle(callbackURL: string) {
  const start = await auth.handler(
    new Request(`${base}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ provider: "google", callbackURL }),
    }),
  );
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  return auth.handler(
    new Request(`${base}/api/auth/callback/google?code=abc&state=${state}`, {
      headers: { cookie: cookieHeaderFrom(start) },
    }),
  );
}

function post(path: string, cookie: string, body: object) {
  return auth.handler(
    new Request(`${base}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie },
      body: JSON.stringify(body),
    }),
  );
}

/** Pergunta ao servidor se os cookies devolvidos valem uma sessão. */
async function signedIn(response: Response) {
  const session = await auth.api.getSession({ headers: new Headers({ cookie: cookieHeaderFrom(response) }) });
  return session?.user.id === userId;
}

beforeAll(async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client-id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret");
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "x", token_type: "Bearer", expires_in: 3600, id_token: fakeIdToken() });
    }
    return realFetch(input, init);
  });
  ({ auth } = await import("@/lib/auth"));
  base = new URL(process.env.BETTER_AUTH_URL!).origin;
  await prisma.user.create({ data: { id: userId, name: "Dono Google", email, emailVerified: true } });
  await prisma.account.create({ data: { id: randomUUID(), userId, accountId: googleId, providerId: "google" } });
});

afterAll(async () => {
  await prisma.twoFactor.deleteMany({ where: { userId } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.account.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("login com Google e 2FA", () => {
  test("sem 2FA entra direto; com 2FA só entra depois do código", async () => {
    const first = await loginWithGoogle("/sign-in");
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toBe("/sign-in");
    expect(await signedIn(first)).toBe(true);

    const enable = await post("/two-factor/enable", cookieHeaderFrom(first), {});
    expect(enable.status).toBe(200);
    const { totpURI } = (await enable.json()) as { totpURI: string };
    expect((await post("/two-factor/verify-totp", cookieHeaderFrom(first), { code: totpFromUri(totpURI) })).status).toBe(200);

    const challenged = await loginWithGoogle("/sign-in");
    expect(challenged.status).toBe(302);
    const location = new URL(challenged.headers.get("location")!);
    expect(location.pathname).toBe("/two-factor");
    expect(location.searchParams.get("next")).toBe("/sign-in");
    expect(await signedIn(challenged), "não pode haver sessão antes do código").toBe(false);

    const verified = await post("/two-factor/verify-totp", cookieHeaderFrom(challenged), {
      code: totpFromUri(totpURI),
    });
    expect(verified.status).toBe(200);
    expect(await signedIn(verified)).toBe(true);
  });
});
