import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";

/**
 * Roda o comando real do worker. Os demais testes passam pelo Vitest (ESM) e
 * não percebem quando o tsx não consegue nem compilar o arquivo de entrada.
 *
 * VERCEL=1 faz o processo parar na primeira checagem, antes de abrir qualquer
 * conexão: chegar nessa mensagem prova que o código compilou e começou a rodar.
 */
describe("boot do worker", () => {
  test("pnpm worker compila e executa a primeira checagem", () => {
    const result = spawnSync("pnpm", ["run", "worker"], {
      encoding: "utf8",
      env: { ...process.env, VERCEL: "1" },
      timeout: 60_000,
    });
    const output = `${result.stdout}${result.stderr}`;

    expect(output).not.toContain("Transform failed");
    expect(output).toContain("não pode rodar num runtime serverless");
  }, 70_000);
});
