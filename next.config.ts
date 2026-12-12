import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const isProduction = process.env.NODE_ENV === "production";

function devOriginHosts(): string[] {
  const rootHost = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "").split(":")[0];
  const hosts = ["lvh.me", rootHost].filter((h): h is string => Boolean(h));
  return [...new Set(hosts)].flatMap((h) => [h, `*.${h}`]);
}

const nextConfig: NextConfig = {
  // Sessões de agente em paralelo usam pastas de build separadas (scripts/with-session.mjs).
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Dev roda em lvh.me:3000 (não localhost) para cookies cross-subdomain
  // funcionarem — sem isso o Next bloqueia recursos de dev (HMR, chunks JS)
  // vindos de um host diferente do esperado (só efeito em dev, sem uso em
  // prod). Precisa também do wildcard de subdomínio: toda rota de tenant
  // ({slug}.lvh.me) serve os mesmos assets de dev, não só o domínio raiz —
  // sem isso a hidratação falha silenciosamente (chunks bloqueados com 403)
  // em qualquer página acessada via subdomínio de tenant.
  // O host do NEXT_PUBLIC_ROOT_DOMAIN também entra, para rodar o dev em outro
  // domínio (ex.: <ip>.sslip.io, alcançável de dentro de containers).
  allowedDevOrigins: devOriginHosts(),
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
    ],
  },
  serverExternalPackages: ["@prisma/client", "prisma"],
  outputFileTracingIncludes: {
    "/api/**/*": ["./generated/prisma/**/*"],
  },
  // Não anuncia o framework (Strix, verificação de produção 2026-12-08).
  poweredByHeader: false,
  // A CSP não fica aqui: ela leva um nonce novo por request e é montada no
  // proxy.ts (lib/security-headers.ts). Rotas fora do matcher do proxy
  // (API, assets estáticos) não renderizam HTML e não precisam dela.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          ...(isProduction
            ? [
                {
                  key: "Strict-Transport-Security",
                  value: "max-age=63072000; includeSubDomains; preload",
                },
                // Isola a janela de popups cross-origin. O login com Google e
                // o Stripe Checkout usam redirect, não popup, então nada
                // depende de window.opener entre origens. Só em produção: em
                // HTTP (dev) o navegador ignora o header e loga erro no console.
                { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
              ]
            : []),
        ],
      },
      {
        // CORP só nas APIs: são as respostas com dados. same-site (e não
        // same-origin) porque os tenants ({slug}.bladiq.com) chamam a API do
        // próprio host e do domínio raiz. Imagens e assets ficam de fora para
        // não quebrar logos em e-mails e prévias de link.
        source: "/api/:path*",
        headers: [
          { key: "Cross-Origin-Resource-Policy", value: "same-site" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // Áreas internas fora dos buscadores, sem precisar listá-las no robots.txt.
        source: "/:area(superadmin|dashboard|onboarding|two-factor)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
