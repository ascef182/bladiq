import { getRootDomain } from "@/lib/tenant-host";

const MAX_LENGTH = 2048;
// Controle (inclui tab, CR e LF) e barra invertida: navegadores normalizam
// "/\evil.com" e "/<tab>/evil.com" para "//evil.com", um destino de fora.
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f\\]/;

interface SafeReturnOptions {
  /** Domínio raiz com porta, se houver. Padrão: NEXT_PUBLIC_ROOT_DOMAIN. */
  rootDomain?: string;
  /** Protocolo esperado ("https:" em produção). Padrão: o de NEXT_PUBLIC_APP_URL. */
  protocol?: string;
}

function defaultProtocol(): string {
  return new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").protocol;
}

/**
 * Endereço para onde voltar depois do login. Só aceita caminho relativo do
 * próprio site ou uma URL do nosso domínio (raiz, app. ou {negócio}.). Todo o
 * resto, inclusive tentativa de redirecionamento para site de fora, cai no
 * destino padrão. Evita que o login vire um redirecionador aberto.
 */
export function resolveSafeReturnUrl(
  raw: string | null | undefined,
  fallback: string,
  options: SafeReturnOptions = {},
): string {
  if (!raw || raw.length > MAX_LENGTH || UNSAFE_CHARACTERS.test(raw)) return fallback;

  if (raw.startsWith("/")) return raw.startsWith("//") ? fallback : raw;

  const rootDomain = options.rootDomain ?? getRootDomain();
  const protocol = options.protocol ?? defaultProtocol();

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fallback;
  }
  if (url.protocol !== protocol || url.username || url.password) return fallback;

  const isOurHost = url.host === rootDomain || url.host.endsWith(`.${rootDomain}`);
  return isOurHost ? url.href : fallback;
}
