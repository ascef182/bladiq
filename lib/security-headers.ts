/**
 * CSP estrita com nonce por request, montada pelo proxy.ts a cada página
 * (ver node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md).
 *
 * script-src: 'nonce-…' + 'strict-dynamic' no lugar do antigo
 * 'unsafe-inline' (Strix, verificação de produção 2026-12-08: com
 * 'unsafe-inline' a CSP não barrava XSS inline). O Next aplica o nonce nos
 * próprios scripts lendo esta CSP do header da request; scripts inline do
 * app (layout raiz, next-themes) recebem o nonce via `x-nonce`. Com
 * 'strict-dynamic', scripts carregados por um script com nonce (chunks do
 * Next, Vercel Analytics) também rodam; host-allowlists como 'self' são
 * ignoradas por navegadores com CSP3 e só servem de fallback para os antigos.
 *
 * style-src continua com 'unsafe-inline': atributos style= (Tailwind
 * arbitrário, motion, Radix) não aceitam nonce, e CSS inline não executa
 * código.
 */
export function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    // unsafe-eval só em dev: o React usa eval para reconstruir stacks do
    // servidor no navegador. Nem React nem Next usam eval em produção.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // blob:: miniatura local da foto de referência (URL.createObjectURL em
    // app/t/[slug]/service-item.tsx). Só em img-src, nunca em script-src.
    // lh3.googleusercontent.com: foto de perfil de quem entra com Google
    // (Better Auth grava em User.image). Host único, sem curinga.
    "img-src 'self' data: blob: https://res.cloudinary.com https://lh3.googleusercontent.com",
    "font-src 'self' data:",
    // *.ingest.us.sentry.io: sem isso o instrumentation-client.ts manda os
    // erros do navegador pro Sentry, mas a própria CSP bloqueia a
    // requisição (connect-src 'self' não cobre origem cross-site).
    "connect-src 'self' https://*.ingest.us.sentry.io",
    // Desafio anti-robô (Turnstile) roda num iframe da Cloudflare.
    "frame-src https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Nonce de 128 bits, base64, novo a cada request. */
export function generateNonce(): string {
  // btoa (e não Buffer): o proxy pode rodar no runtime Edge, que não tem Buffer.
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
  );
}
