import { createAuthClient } from "better-auth/react"; // make sure to import from better-auth/react
import {
  adminClient,
  organizationClient,
  twoFactorClient,
} from "better-auth/client/plugins";
import { ac, roles } from "./auth/permissions";
import { needsCaptchaHeader, takeTurnstileToken } from "./turnstile-client";

export const authClient = createAuthClient({
  fetchOptions: {
    // Turnstile: o token do widget vai no cabeçalho que o plugin de captcha
    // do servidor lê (lib/auth.ts). Sem widget na página, nada é enviado.
    onRequest: (context) => {
      if (!needsCaptchaHeader(context.url)) return context;
      const token = takeTurnstileToken();
      if (token) context.headers.set("x-captcha-response", token);
      return context;
    },
  },
  plugins: [
    organizationClient({ ac, roles }),
    adminClient(),
    twoFactorClient(),
  ],
});

/**
 * signIn.email() não tipa a resposta de 2FA (o schema OpenAPI de
 * /sign-in/email só declara redirect/token/user), mas em runtime o plugin
 * two-factor devolve { twoFactorRedirect: true, error: null } quando a
 * conta tem 2FA ativo — sem sessão criada ainda, só um cookie temporário.
 * Guard manual porque o tipo gerado não cobre essa união.
 */
export function isTwoFactorRedirect(data: unknown): boolean {
  return !!data && typeof data === "object" && (data as { twoFactorRedirect?: unknown }).twoFactorRedirect === true;
}
