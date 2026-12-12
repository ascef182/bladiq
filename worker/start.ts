import "dotenv/config";
import { assertRuntimeEnv } from "@/lib/env";
import { enforceRuntimeDbSecurity } from "@/lib/ops/enforce-runtime-db-security";

/**
 * Ponto de entrada do worker: valida o ambiente e só então carrega ./index, que
 * cria as filas ao ser importado.
 *
 * As checagens ficam numa função porque o projeto não é "type": "module": o tsx
 * compila para CommonJS, que não aceita `await` no topo do arquivo.
 */

/**
 * O worker mantém conexão Redis/BullMQ persistente, que uma function serverless
 * não sustenta (docs/DEPLOYMENT.md, "Process model: web vs worker"). Melhor
 * falhar na hora do que "subir" e nunca processar nada.
 */
function assertNotServerless(): void {
  const marker = process.env.VERCEL
    ? "VERCEL"
    : process.env.AWS_LAMBDA_FUNCTION_NAME
      ? "AWS_LAMBDA_FUNCTION_NAME"
      : null;
  if (marker) {
    throw new Error(
      `worker não pode rodar num runtime serverless (detectado via ${marker}). ` +
        "Ele precisa de um processo persistente de longa duração -- ver docs/DEPLOYMENT.md.",
    );
  }
}

async function start(): Promise<void> {
  assertNotServerless();
  assertRuntimeEnv("worker");
  await enforceRuntimeDbSecurity();
  await import("./index");
}

start().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.stack : String(error)}\n`,
  );
  process.exit(1);
});
