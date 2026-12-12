import { describe, expect, test } from "vitest";
import { assertSessionDatabase } from "../helpers/db-guard";

const url = (database: string) => `postgresql://usuario:senha@localhost:5433/${database}`;

describe("proteção do banco de demonstração", () => {
  test("sessão de agente é recusada no banco da demonstração", () => {
    expect(() => assertSessionDatabase(url("aparatus"), "a")).toThrow(/demonstração/);
    expect(() => assertSessionDatabase(url("aparatus"), "b")).toThrow(/demonstração/);
  });

  test("a recusa não revela a senha", () => {
    let message = "";
    try {
      assertSessionDatabase(url("aparatus"), "a");
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("demonstração");
    expect(message).not.toContain("senha");
  });

  test("sessão só aceita o próprio banco", () => {
    expect(() => assertSessionDatabase(url("aparatus_a"), "a")).not.toThrow();
    expect(() => assertSessionDatabase(url("aparatus_b"), "b")).not.toThrow();
    expect(() => assertSessionDatabase(url("aparatus_b"), "a")).toThrow(/outra sessão|não pertence/);
  });

  test("banco com nome parecido não escapa da regra", () => {
    expect(() => assertSessionDatabase(url("Aparatus"), "a")).toThrow();
    expect(() => assertSessionDatabase(url("aparatus?x=1"), "a")).toThrow();
  });

  test("sem sessão declarada (dona usando o banco dela) nada é bloqueado", () => {
    expect(() => assertSessionDatabase(url("aparatus"), undefined)).not.toThrow();
  });
});
