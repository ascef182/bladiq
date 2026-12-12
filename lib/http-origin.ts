import { getRootDomain } from "@/lib/tenant-host";

/**
 * Defesa de CSRF para rotas de API que mudam dados e autenticam por cookie.
 *
 * O cookie de sessão vale em todos os subdomínios (crossSubDomainCookies), e o
 * navegador o envia em qualquer requisição do mesmo site. Por isso uma rota
 * destrutiva não pode confiar só no cookie: exige que o cabeçalho `Origin`
 * (que o navegador preenche sozinho e a página não consegue forjar) seja o
 * domínio raiz ou um subdomínio dele. Sem `Origin` (cliente que não é
 * navegador) a requisição é recusada: nenhuma rota destrutiva é feita para
 * uso por script externo.
 */
export function isSameSiteOrigin(origin: string | null | undefined, rootDomain: string = getRootDomain()): boolean {
  let host: string;
  let protocol: string;
  try {
    // Sem Origin (null, undefined ou vazio) o construtor lança e cai no catch: recusado.
    // Stryker disable next-line StringLiteral: equivalente. Qualquer texto que não seja URL válida lança do mesmo jeito.
    const parsed = new URL(origin ?? "");
    host = parsed.host.toLowerCase();
    protocol = parsed.protocol;
  } catch {
    return false;
  }
  const root = rootDomain.toLowerCase();
  // Fora do ambiente local, só HTTPS: uma página servida em http pode ter
  // sido injetada por quem controla a rede.
  if (protocol !== "https:" && !isLocalDevRoot(root)) return false;
  return host === root || host.endsWith(`.${root}`);
}

function isLocalDevRoot(root: string): boolean {
  const name = root.split(":")[0] ?? root;
  return name === "localhost" || name.endsWith(".localhost") || name === "lvh.me";
}
