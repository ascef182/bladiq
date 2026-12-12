/**
 * Resolução de tenant a partir do host HTTP.
 * Usada pelo proxy (rewrite de subdomínio) e pela cadeia de safe-action
 * clients — o tenant vem SEMPRE do host, nunca de input do cliente.
 */

/**
 * Subdomínios que nunca podem virar slug de tenant — nem por resolução de
 * host (resolveTenantSlug) nem por criação de Organization
 * (create-organization.ts). "app" é o diretório de descoberta do cliente
 * final: app.bladiq.com é servido por este mesmo app (proxy.ts reescreve
 * pra /app, ver app/app/page.tsx), decisão de 2026-07-22 — extrair pra um
 * deploy/repo separado fica pra quando a operação conjunta virar gargalo
 * real de escala, não antes.
 */
export const RESERVED_SUBDOMAINS = ["www", "app", "api", "admin"] as const;

/**
 * Nomes que, como subdomínio, se passariam por uma tela oficial. O cookie de
 * sessão vale em todos os subdomínios, então um negócio chamado "login" teria
 * endereço com cara de oficial dentro do nosso domínio. Valem SÓ no cadastro de
 * novos negócios (não entram no roteamento, para não derrubar negócios que já
 * existem com algum desses nomes).
 */
const SLUGS_BLOCKED_AT_SIGNUP: ReadonlySet<string> = new Set([
  ...RESERVED_SUBDOMAINS,
  "login", "signin", "sign-in", "signup", "sign-up", "auth", "oauth", "account", "conta", "entrar", "cadastro",
  "secure", "seguro", "seguranca", "security",
  "support", "suporte", "help", "ajuda", "contato", "contact",
  "billing", "pay", "pagamento", "pagamentos", "payments", "checkout", "cobranca",
  "mail", "email", "smtp", "status", "dashboard", "painel", "superadmin", "staff", "root",
  "static", "assets", "cdn", "docs", "blog", "privacy", "terms",
  "bladiq", "stripe", "google", "apple", "meta", "instagram", "whatsapp",
]);

/** Marca no nome também é bloqueada: "bladiq-oficial", "suporte-bladiq". */
const BRAND_MARKER = "bladiq";

export function isSlugAllowedForSignup(slug: string): boolean {
  return !SLUGS_BLOCKED_AT_SIGNUP.has(slug) && !slug.includes(BRAND_MARKER);
}

/** true quando o host é exatamente o subdomínio reservado "app" (diretório
 * de descoberta) — usado pelo proxy pra decidir o rewrite pra /app. */
export function isDiscoveryAppHost(host: string | null): boolean {
  if (!host) return false;
  return host.toLowerCase() === `app.${getRootDomain()}`;
}

export function getRootDomain(): string {
  return process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000";
}

/**
 * URL absoluta de um tenant, com o protocolo certo — hardcoded "https://"
 * quebra em dev local (Next dev não serve TLS; https://{slug}.localhost:3000
 * nunca conecta). Protocolo derivado de NEXT_PUBLIC_APP_URL, que já é
 * "http://" localmente e "https://" em produção.
 */
export function getTenantUrl(slug: string, path = ""): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const protocol = new URL(appUrl).protocol;
  return `${protocol}//${slug}.${getRootDomain()}${path}`;
}

/**
 * URL absoluta do domínio raiz (sem slug de tenant) — necessária para
 * navegar a partir de um subdomínio de tenant para uma rota que só existe
 * no domínio raiz (ex.: /sign-in). Um caminho relativo nesse cenário seria
 * capturado pelo rewrite de tenant do proxy e resultaria em 404.
 */
export function getRootUrl(path = ""): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const protocol = new URL(appUrl).protocol;
  return `${protocol}//${getRootDomain()}${path}`;
}

/**
 * Extrai o slug do tenant de um host como "barbearia-x.bladiq.com".
 * Retorna null para o domínio raiz (marketing/admin), www, hosts de outra
 * zona ou subdomínios aninhados.
 */
export function resolveTenantSlug(host: string | null): string | null {
  if (!host) return null;
  const root = getRootDomain();
  const normalized = host.toLowerCase();
  // O domínio raiz não termina em ".{root}", e "www" é subdomínio reservado: os dois caem fora daqui sem checagem própria.
  if (!normalized.endsWith(`.${root}`)) return null;
  const slug = normalized.slice(0, -(root.length + 1));
  if (!slug || slug.includes(".") || (RESERVED_SUBDOMAINS as readonly string[]).includes(slug)) return null;
  return slug;
}
