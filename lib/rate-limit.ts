import { headers } from "next/headers";
import { createHmac } from "node:crypto";
import Redis from "ioredis";
import { logger } from "@/lib/logger";
import { getIpFromHeaders, normalizeIpForRateLimit } from "@/lib/client-ip";

export { normalizeIpForRateLimit };

// maxRetriesPerRequest baixo: sem Redis disponível, um comando falha depois
// de 1 tentativa de reconexão (rejeita a Promise) em vez de enfileirar e
// tentar de novo até o limite padrão do ioredis (20), o que travava
// login/reset por vários segundos. Mantém a fila offline padrão ligada —
// necessária pro lazyConnect funcionar (o primeiro comando dispara a
// conexão inicial e precisa esperar o handshake, não é uma falha real).
// retryStrategy mantém a reconexão em segundo plano (com backoff, até 5s)
// pra voltar sozinho quando o Redis voltar — só o comando em voo falha
// rápido, a conexão não desiste. O rate-limit continua fail-closed
// (decisão deliberada): sem Redis, a tentativa de login/reset é rejeitada,
// não liberada sem limite.
// connectTimeout explícito (bate com o default do ioredis, 10s) — deixa
// documentado e ajustável sem depender do default da lib; é o que teria
// virado "connect ETIMEDOUT" em produção se o host de Redis estivesse
// inalcançável (SYN nunca respondido) em vez de lento.
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 10_000,
  retryStrategy: (times) => Math.min(times * 200, 5000),
});

// Sem handler, cada tentativa de reconexão falha emite um "Unhandled error
// event" no processo Node — com o backoff acima isso ainda seria um log a
// cada poucos segundos enquanto o Redis estiver fora. Loga só a primeira
// falha (silencia as repetições) e reseta quando a conexão volta, pra não
// inundar o console mas também não perder o sinal de que algo está errado.
let loggedRedisError = false;
redis.on("error", (err) => {
  if (!loggedRedisError) {
    console.error(
      "[redis] connection error (further errors suppressed until reconnected):",
      err.message,
    );
    loggedRedisError = true;
  }
});
redis.on("ready", () => {
  loggedRedisError = false;
});

/**
 * Storage secundário do Better Auth (rate limit + sessão) em Redis — sem
 * isso, o limitador em memória do próprio Better Auth não funciona
 * corretamente com web escalado horizontalmente (cada instância teria seu
 * próprio contador).
 */
export const authSecondaryStorage = {
  get: (key: string) => redis.get(key),
  set: (key: string, value: string, ttl?: number) =>
    ttl ? redis.set(key, value, "EX", ttl) : redis.set(key, value),
  delete: async (key: string) => {
    await redis.del(key);
  },
  getAndDelete: (key: string) => redis.getdel(key),
  increment: async (key: string, ttl: number) => {
    const [[, count]] = (await redis
      .multi()
      .incr(key)
      .expire(key, ttl, "NX")
      .exec()) as [[Error | null, number], unknown];
    return count;
  },
};

export async function getClientIp(): Promise<string> {
  const h = await headers();
  return getIpFromHeaders(h);
}

export function getIpFromRequest(request: Request): string {
  return getIpFromHeaders(request.headers);
}

export function hashIpAddress(ip: string): string {
  const secret =
    process.env.CONSENT_IP_HASH_SECRET ?? process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("IP hashing secret is not configured");
  return createHmac("sha256", secret).update(ip).digest("hex");
}

/** IP do cliente já pronto para compor chave de rate limit (ver normalizeIpForRateLimit). */
export async function getRateLimitIp(): Promise<string> {
  return normalizeIpForRateLimit(await getClientIp());
}

/**
 * Janela fixa por chave (ex.: `booking-hold:{ip}:{organizationId}`).
 * INCR e EXPIRE na mesma transação (MULTI).
 *
 * Nota sobre o rate limit de login do Better Auth (lib/auth.ts): ele usa
 * `authSecondaryStorage` acima diretamente (get/set/delete genéricos,
 * compartilhados com storage de sessão), não passa por esta função — não
 * há um ponto de interceptação limpo pra logar só as negações de login
 * sem depender do naming interno de chave do Better Auth, que não é
 * contrato público. Visibilidade de força bruta em login é logada em
 * app/api/auth/[...all]/route.ts (checa o status 429 da Response na borda
 * HTTP, já que o Better Auth não expõe um hook público pra essas negações).
 */
export async function checkRateLimit(
  key: string,
  { windowSeconds, max }: { windowSeconds: number; max: number },
): Promise<{ allowed: boolean; remaining: number }> {
  // Mesma transação atômica do Better Auth: sem chave órfã sem validade, e o
  // NX não empurra o fim da janela a cada tentativa.
  const count = await authSecondaryStorage.increment(key, windowSeconds);
  const allowed = count <= max;
  if (!allowed) {
    logger({ rateLimitKey: key, count, max }).warn({}, "rate_limit.denied");
  }
  return { allowed, remaining: Math.max(0, max - count) };
}
