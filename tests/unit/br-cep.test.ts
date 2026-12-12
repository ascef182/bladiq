import { describe, expect, test } from "vitest";
import {
  formatCepInput,
  normalizeCep,
  parseViaCepResponse,
} from "@/lib/br/cep";

describe("normalizeCep", () => {
  test.each([
    ["01310-100", "01310100"],
    ["01310100", "01310100"],
    [" 01.310-100 ", "01310100"],
  ])("aceita %s", (input, expected) => {
    expect(normalizeCep(input)).toBe(expected);
  });

  test.each(["", "0131010", "013101000", "abcdefgh", null, undefined])(
    "recusa %s",
    (input) => {
      expect(normalizeCep(input as string | null | undefined)).toBeNull();
    },
  );
});

describe("formatCepInput", () => {
  test("aplica a máscara aos poucos e corta o excesso", () => {
    expect(formatCepInput("0131")).toBe("0131");
    expect(formatCepInput("013101")).toBe("01310-1");
    expect(formatCepInput("01310100")).toBe("01310-100");
    expect(formatCepInput("0131010099999")).toBe("01310-100");
    expect(formatCepInput("ab01c310-100")).toBe("01310-100");
  });
});

describe("parseViaCepResponse", () => {
  test("lê uma resposta completa", () => {
    expect(
      parseViaCepResponse({
        cep: "01310-100",
        logradouro: "Avenida Paulista",
        bairro: "Bela Vista",
        localidade: "São Paulo",
        uf: "sp",
      }),
    ).toEqual({
      street: "Avenida Paulista",
      district: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    });
  });

  test("CEP geral de cidade pequena vem sem rua e continua útil", () => {
    expect(
      parseViaCepResponse({
        logradouro: "",
        bairro: "",
        localidade: "Pequenópolis",
        uf: "GO",
      }),
    ).toEqual({
      street: "",
      district: "",
      city: "Pequenópolis",
      state: "GO",
    });
  });

  test.each([
    { erro: true },
    { erro: "true" },
    {},
    { localidade: "" },
    { localidade: 42 },
    null,
    "texto",
    [],
    7,
  ])("devolve null para %j", (payload) => {
    expect(parseViaCepResponse(payload)).toBeNull();
  });

  test("não confia no tamanho nem no tipo dos campos", () => {
    const result = parseViaCepResponse({
      localidade: "x".repeat(500),
      logradouro: { a: 1 },
      uf: "SPXYZ",
    });
    expect(result?.city).toHaveLength(120);
    expect(result?.street).toBe("");
    expect(result?.state).toBe("SP");
  });
});
