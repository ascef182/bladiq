import { NextRequest, NextResponse } from "next/server";
import { isDiscoveryAppHost, resolveTenantSlug } from "@/lib/tenant-host";
import { buildCsp, generateNonce } from "@/lib/security-headers";

/**
 * Roteamento por host (plano, seção 7):
 * - {slug}.bladiq.com  -> rewrite interno para /t/{slug}/...
 * - app.bladiq.com     -> rewrite interno para /app/... (diretório de
 *   descoberta do cliente final, ver lib/tenant-host.ts#isDiscoveryAppHost)
 * - domínio raiz         -> marketing/admin, sem rewrite; /t/* é bloqueado
 *   (as rotas de tenant só existem via rewrite, nunca por path público).
 */
// app/dashboard/ é tenant-scoped (resolve o slug do host, ver
// lib/tenant-host.ts) mas vive fora de app/t/[slug]/ — sem essa exceção, o
// rewrite abaixo mandaria {slug}.{root}/dashboard para /t/{slug}/dashboard,
// que não existe (404 na aplicação autenticada inteira).
const RESERVED_PREFIXES = [
  "/dashboard",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/accept-invitation",
  "/onboarding",
];

// Ícones/manifest PWA (app/icon.tsx, app/apple-icon.tsx, app/icons/[size]/,
// app/manifest.ts) são servidos na raiz do domínio, não sob /app nem /t/{slug}
// — sem essa exceção o rewrite abaixo os reescreve para /app/icons/192 ou
// /t/{slug}/icons/192, que não existem (404 do manifest em toda instalação PWA).
const PWA_ASSET_PATHS = ["/icon", "/apple-icon", "/manifest.webmanifest"];
function isPwaAssetPath(pathname: string) {
  return PWA_ASSET_PATHS.includes(pathname) || pathname.startsWith("/icons/");
}

/**
 * CSP com nonce novo a cada página (lib/security-headers.ts). Vai em três
 * lugares: no header da request, de onde o Next extrai o nonce para os
 * próprios scripts; em `x-nonce`, para os scripts inline do app (layout
 * raiz); e na resposta, que é o que o navegador aplica.
 */
export default function proxy(request: NextRequest) {
  const nonce = generateNonce();
  const csp = buildCsp(nonce);

  // x-pathname: permite que Server Components (ex.: dashboard/layout.tsx,
  // enforcement de MFA) leiam o pathname atual via headers() — Next.js não
  // expõe isso nativamente fora de Client Components.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = route(request, requestHeaders);
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

function route(request: NextRequest, requestHeaders: Headers): NextResponse {
  const { pathname } = request.nextUrl;
  const host = request.headers.get("host");
  const slug = resolveTenantSlug(host);

  if (isPwaAssetPath(pathname)) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  if (!slug) {
    if (pathname === "/t" || pathname.startsWith("/t/")) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    if (isDiscoveryAppHost(host)) {
      const url = request.nextUrl.clone();
      // Stryker disable next-line ConditionalExpression,StringLiteral: equivalente. O NextURL tira a barra final ("/app/" vira "/app"), verificado em tests/unit/proxy-routing.test.ts.
      url.pathname = `/app${pathname === "/" ? "" : pathname}`;
      return NextResponse.rewrite(url, {
        request: { headers: requestHeaders },
      });
    }
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  if (
    RESERVED_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )
  ) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const url = request.nextUrl.clone();
  // Stryker disable next-line ConditionalExpression,StringLiteral: equivalente. O NextURL tira a barra final ("/t/slug/" vira "/t/slug").
  url.pathname = `/t/${slug}${pathname === "/" ? "" : pathname}`;
  return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
}

export const config = {
  // Exclui API routes (resolvem tenant pelo host diretamente) e assets.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
