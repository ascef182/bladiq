/**
 * Sessões de agente (AGENT_SESSION=a|b) usam bancos próprios e nunca o banco da
 * demonstração e da proprietária. Chamado antes de qualquer preparo ou limpeza de dados.
 */
const DEMO_DATABASE = "aparatus";

function databaseName(rawUrl: string): string {
  try {
    return decodeURIComponent(new URL(rawUrl).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

export function assertSessionDatabase(rawUrl: string, session: string | undefined): void {
  if (!session) return;
  const name = databaseName(rawUrl);
  const expected = `${DEMO_DATABASE}_${session}`;
  if (name.toLowerCase() === DEMO_DATABASE) {
    throw new Error(
      `Recusado: a sessão "${session}" tentou usar o banco da demonstração ("${DEMO_DATABASE}"). ` +
        `Use o seu banco ("${expected}") com: node scripts/with-session.mjs ${session} <comando>.`,
    );
  }
  if (name !== expected) {
    throw new Error(
      `Recusado: o banco "${name}" não pertence à sessão "${session}" (esperado "${expected}"); pode ser de outra sessão.`,
    );
  }
}
