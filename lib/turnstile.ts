import { logger } from "@/lib/logger";

/**
 * Cloudflare Turnstile: barra robôs em cadastro, login, "esqueci a senha" e
 * reserva sem conta. Só liga com as DUAS chaves: com só o segredo, o servidor
 * exigiria um desafio que a página nunca mostra e ninguém conseguiria entrar.
 */
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5000;

export function isTurnstileEnabled(): boolean {
  return Boolean(
    process.env.TURNSTILE_SECRET_KEY &&
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  );
}

/** Desligado: true. Ligado: só true com confirmação da Cloudflare (falha fechada). */
export async function verifyTurnstileToken(
  token: string | null | undefined,
  ip: string,
): Promise<boolean> {
  if (!isTurnstileEnabled()) return true;
  if (!token) return false;
  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      body: new URLSearchParams({
        secret: process.env.TURNSTILE_SECRET_KEY ?? "",
        response: token,
        remoteip: ip,
      }),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  } catch (error) {
    logger({}).warn(
      { errName: error instanceof Error ? error.name : "unknown" },
      "turnstile.verify_failed",
    );
    return false;
  }
}
