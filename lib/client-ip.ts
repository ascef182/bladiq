import { isIP } from "node:net";

/** Só aceita texto que seja de fato um IPv4/IPv6; qualquer outra coisa vira "unknown". */
function validIp(value: string | null | undefined): string | null {
  const ip = value?.trim();
  return ip && isIP(ip) ? ip : null;
}

/**
 * IP do cliente a partir do cabeçalho que a infraestrutura CONFIGURADA garante.
 *
 * Nenhum cabeçalho vindo do cliente é confiável por si só: quem decide é
 * TRUSTED_PROXY_IP_HEADER, que precisa ser o cabeçalho que a borda real escreve
 * ou sobrescreve. Em todos os modos o valor é validado como IP (lixo vira
 * "unknown"). Para x-forwarded-for usamos o ÚLTIMO valor, nunca o primeiro:
 * um proxy que acrescenta ao cabeçalho (nginx, por exemplo) deixa o texto do
 * cliente à esquerda, e só o valor mais à direita foi escrito pelo proxy. Numa
 * borda que sobrescreve o cabeçalho (o caso esperado na Vercel) existe um único
 * valor, e primeiro e último coincidem.
 */
export function getIpFromHeaders(h: Headers): string {
  const trustedHeader = process.env.TRUSTED_PROXY_IP_HEADER?.toLowerCase();
  if (trustedHeader === "cf-connecting-ip") {
    return validIp(h.get("cf-connecting-ip")) ?? "unknown";
  }
  if (trustedHeader === "x-real-ip") {
    return validIp(h.get("x-real-ip")) ?? "unknown";
  }
  if (trustedHeader === "x-forwarded-for") {
    const hops = (h.get("x-forwarded-for") ?? "")
      .split(",")
      .map((hop) => hop.trim())
      .filter(Boolean);
    return validIp(hops.at(-1)) ?? "unknown";
  }
  if (process.env.NODE_ENV === "production") return "unknown";
  // Desenvolvimento sem cabeçalho configurado: sem proxy, vale o que vier.
  const forwardedFor = h.get("x-forwarded-for")?.split(",")[0];
  return validIp(forwardedFor) ?? validIp(h.get("x-real-ip")) ?? "unknown";
}

function expandIPv6(ip: string): string[] {
  const dotted =
    ip.lastIndexOf(".") === -1 ? null : ip.slice(ip.lastIndexOf(":") + 1);
  let text = ip;
  if (dotted) {
    const [a = 0, b = 0, c = 0, d = 0] = dotted.split(".").map(Number);
    text = `${ip.slice(0, ip.lastIndexOf(":") + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [left = "", right = ""] = text.split("::");
  const head = left ? left.split(":") : [];
  const tail = text.includes("::") && right ? right.split(":") : [];
  const fill = text.includes("::")
    ? Array(8 - head.length - tail.length).fill("0")
    : [];
  return [...head, ...fill, ...tail].map((group) =>
    group.padStart(4, "0").toLowerCase(),
  );
}

/**
 * Chave de rate limit para um IP: IPv6 vira o prefixo /64 (um único assinante
 * recebe 2^64 endereços, então limitar por endereço completo não limita nada) e
 * IPv4 embutido em IPv6 volta a ser IPv4. "unknown" e texto inválido ficam como "unknown".
 */
export function normalizeIpForRateLimit(ip: string): string {
  if (!isIP(ip)) return "unknown";
  if (isIP(ip) === 4) return ip;
  const groups = expandIPv6(ip);
  const mapped =
    groups.slice(0, 5).every((g) => g === "0000") && groups[5] === "ffff";
  if (mapped) {
    const high = Number.parseInt(groups[6]!, 16);
    const low = Number.parseInt(groups[7]!, 16);
    return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}
