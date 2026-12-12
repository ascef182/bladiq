/**
 * Destino pós-verificação vindo da URL: só caminho relativo ou endereço do
 * próprio domínio (raiz e subdomínios). Qualquer outra coisa vira "/", para a
 * tela do código não servir de redirecionador para sites de terceiros.
 */
export function safeNextUrl(next: string | string[] | undefined, rootDomain: string): string {
  if (typeof next !== "string" || !next) return "/";
  // "//host" e "/\host" são lidos pelo navegador como outro site.
  if (next.startsWith("/")) return /^\/[/\\]/.test(next) || /[\t\r\n]/.test(next) ? "/" : next;
  try {
    const url = new URL(next);
    const root = rootDomain.split(":")[0];
    const sameSite = url.hostname === root || url.hostname.endsWith(`.${root}`);
    return sameSite && (url.protocol === "https:" || url.protocol === "http:") ? url.href : "/";
  } catch {
    return "/";
  }
}
