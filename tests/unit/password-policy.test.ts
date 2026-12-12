import { describe, expect, test } from "vitest";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPassword,
  generateStrongPassword,
  scorePassword,
} from "@/lib/auth/password-policy";

describe("regra de senha", () => {
  test("exige no mínimo 12 caracteres", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(checkPassword("Ab3$efgh!jk")).toEqual({ ok: false, reason: "tooShort" }); // 11
    expect(checkPassword("Ab3$efgh!jkL")).toEqual({ ok: true }); // 12
  });

  test("recusa senha longa demais para não pesar no servidor", () => {
    expect(checkPassword("aB3$".repeat(PASSWORD_MAX_LENGTH))).toEqual({ ok: false, reason: "tooLong" });
  });

  test.each(["password1234", "Password123456", "senha1234567", "Senha@12345678", "123456789012", "qwertyuiop12"])(
    "recusa senha comum: %s",
    (password) => {
      expect(checkPassword(password)).toEqual({ ok: false, reason: "tooCommon" });
    },
  );

  test.each(["aaaaaaaaaaaa", "abcdefghijkl", "111111111111"])("recusa repetição e sequência: %s", (password) => {
    expect(checkPassword(password)).toEqual({ ok: false, reason: "tooCommon" });
  });

  test("recusa senha que contém a parte local do e-mail", () => {
    expect(checkPassword("maria.silva-2026!", { email: "maria.silva@example.com" })).toEqual({
      ok: false,
      reason: "containsEmail",
    });
  });

  test("aceita frase longa e senha aleatória", () => {
    expect(checkPassword("cavalo bateria grampo certo")).toEqual({ ok: true });
    expect(checkPassword("k7#Rw9!pQz2@")).toEqual({ ok: true });
  });

  test("a nota de força cresce com tamanho e variedade", () => {
    expect(scorePassword("abc")).toBe(0);
    expect(scorePassword("password1234")).toBe(0); // comum nunca passa de 0
    expect(scorePassword("cavalo bateria")).toBeGreaterThanOrEqual(2);
    expect(scorePassword("k7#Rw9!pQz2@mN4")).toBe(4);
  });

  test("gera senha forte, aleatória, do tamanho pedido e que passa na própria regra", () => {
    const first = generateStrongPassword();
    const second = generateStrongPassword();
    expect(first).toHaveLength(20);
    expect(first).not.toBe(second);
    expect(checkPassword(first)).toEqual({ ok: true });
    expect(first).toMatch(/[a-z]/);
    expect(first).toMatch(/[A-Z]/);
    expect(first).toMatch(/\d/);
    expect(first).toMatch(/[^A-Za-z0-9]/);
    expect(generateStrongPassword(32)).toHaveLength(32);
  });
});
