/**
 * Token do desafio Turnstile no navegador. O widget grava aqui; o cliente de
 * autenticação e a reserva sem conta consomem. Cada token vale uma única vez,
 * então quem consome pede um desafio novo em seguida.
 */
let currentToken: string | null = null;
let resetWidget: (() => void) | null = null;

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

export function setTurnstileToken(token: string | null): void {
  currentToken = token;
}

export function registerTurnstileReset(reset: (() => void) | null): void {
  resetWidget = reset;
}

/** Devolve o token atual (se houver), esvazia e já pede um desafio novo. */
export function takeTurnstileToken(): string | undefined {
  const token = currentToken ?? undefined;
  currentToken = null;
  if (token) resetWidget?.();
  return token;
}

const CAPTCHA_PATHS = ["/sign-up/email", "/sign-in/email", "/request-password-reset"];

/** As rotas do Better Auth que o plugin de captcha protege. */
export function needsCaptchaHeader(url: string | URL): boolean {
  const path = typeof url === "string" ? url : url.pathname;
  return CAPTCHA_PATHS.some((suffix) => path.split("?")[0]?.endsWith(suffix));
}
