#!/usr/bin/env node
// Roda um comando com o ambiente isolado de uma sessão de agente.
//   node scripts/with-session.mjs a pnpm dev
//   node scripts/with-session.mjs b pnpm exec playwright test
// Cada sessão tem o seu banco, o seu Redis lógico e a sua porta. O banco "aparatus"
// (demonstração e proprietária) nunca é usado por sessões de agente.
// Ver docs/ops/modo-de-trabalho-em-conjunto.md.
import { spawn } from "node:child_process";

const SESSIONS = {
  a: { database: "aparatus_a", redisDb: 1, port: 3101 },
  b: { database: "aparatus_b", redisDb: 2, port: 3102 },
};

const [, , key, ...command] = process.argv;
const session = SESSIONS[key];
if (!session || command.length === 0) {
  console.error("Uso: node scripts/with-session.mjs <a|b> <comando...>");
  process.exit(2);
}

process.loadEnvFile(".env");

function withDatabase(rawUrl, database) {
  if (!rawUrl) throw new Error("DATABASE_URL ausente no .env");
  const url = new URL(rawUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

function withRedisDb(rawUrl, db) {
  const url = new URL(rawUrl ?? "redis://localhost:6380");
  url.pathname = `/${db}`;
  return url.toString();
}

const root = `lvh.me:${session.port}`;
const origin = `http://${root}`;
const env = {
  ...process.env,
  AGENT_SESSION: key,
  PORT: String(session.port),
  DATABASE_URL: withDatabase(process.env.DATABASE_URL, session.database),
  RUNTIME_DATABASE_URL: withDatabase(process.env.RUNTIME_DATABASE_URL ?? process.env.DATABASE_URL, session.database),
  REDIS_URL: withRedisDb(process.env.REDIS_URL, session.redisDb),
  NEXT_PUBLIC_ROOT_DOMAIN: root,
  NEXT_PUBLIC_APP_URL: origin,
  BETTER_AUTH_URL: origin,
  // Cada sessão usa o próprio diretório de build: duas sessões no mesmo .next travam uma à outra.
  NEXT_DIST_DIR: `.next-session-${key}`,
};

console.error(`[sessão ${key}] banco=${session.database} redis=/${session.redisDb} porta=${session.port}`);
const child = spawn(command[0], command.slice(1), { env, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 1));
