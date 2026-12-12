import { createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";

/** Retorno do provedor externo (navegação do navegador, termina em redirect). */
const OAUTH_CALLBACK_PATH = "/callback/:id";
/** Login social por ID token, sem redirect: responde JSON. */
const SOCIAL_SIGN_IN_PATH = "/sign-in/social";

/**
 * O plugin twoFactor do Better Auth só faz o desafio nos logins por senha
 * (signInPaths em dist/plugins/two-factor/index.mjs): quem entrava com Google
 * recebia a sessão completa mesmo com 2FA ativo.
 *
 * Aqui o mesmo desafio do plugin passa a valer nas rotas sociais. No retorno do
 * Google, a resposta JSON do desafio é trocada por um redirect para a tela do
 * código, levando o destino original em `next`.
 *
 * tests/integration/two-factor-google-login.test.ts quebra se uma versão nova do
 * Better Auth mudar essa estrutura.
 */
export function twoFactorForAllSignIns(options: Parameters<typeof twoFactor>[0], verifyUrl: string) {
  const plugin = twoFactor(options);
  const [challenge] = plugin.hooks.after;

  return {
    ...plugin,
    hooks: {
      ...plugin.hooks,
      after: [
        {
          matcher: (context: Parameters<typeof challenge.matcher>[0]) =>
            challenge.matcher(context) ||
            context.path === OAUTH_CALLBACK_PATH ||
            context.path === SOCIAL_SIGN_IN_PATH,
          handler: challenge.handler,
        },
        {
          matcher: (context: Parameters<typeof challenge.matcher>[0]) => context.path === OAUTH_CALLBACK_PATH,
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned as { twoFactorRedirect?: boolean } | undefined;
            if (!returned?.twoFactorRedirect) return;
            // O redirect do callback ainda está nos headers da resposta.
            const next = ctx.context.responseHeaders?.get("location") ?? "/";
            throw ctx.redirect(`${verifyUrl}?next=${encodeURIComponent(next)}`);
          }),
        },
      ],
    },
  };
}
