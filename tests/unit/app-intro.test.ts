import { beforeEach, describe, expect, test } from "vitest";
import {
  APP_INTRO_STORAGE_KEY,
  parseAppIntroFlag,
  readAppIntroFlag,
  resetAppIntroMemoryForTests,
  shouldShowAppIntro,
  writeAppIntroFlag,
  type StorageLike,
} from "@/lib/app-intro";

function memoryStorage(
  initial: Record<string, string> = {},
): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const blockedStorage: StorageLike = {
  getItem: () => {
    throw new DOMException("bloqueado", "SecurityError");
  },
  setItem: () => {
    throw new DOMException("bloqueado", "SecurityError");
  },
};

beforeEach(() => resetAppIntroMemoryForTests());

describe("quando mostrar a introdução", () => {
  const first = { authenticated: false, flag: null, hasFilter: false } as const;

  test("primeira visita anônima à raiz do app: mostra", () => {
    expect(shouldShowAppIntro(first)).toBe(true);
  });

  test("quem está conectado nunca vê, mesmo sem sinalizador neste navegador", () => {
    expect(shouldShowAppIntro({ ...first, authenticated: true })).toBe(false);
  });

  test.each(["done", "skipped"] as const)(
    "quem já %s não vê de novo",
    (flag) => {
      expect(shouldShowAppIntro({ ...first, flag })).toBe(false);
    },
  );

  test("busca ou categoria na URL não é interrompida", () => {
    expect(shouldShowAppIntro({ ...first, hasFilter: true })).toBe(false);
  });
});

describe("sinalizador no navegador", () => {
  test("grava e lê concluído e pulado", () => {
    const storage = memoryStorage();
    expect(writeAppIntroFlag("done", storage)).toBe(true);
    expect(storage.data[APP_INTRO_STORAGE_KEY]).toBe("done");
    expect(readAppIntroFlag(storage)).toBe("done");
    expect(writeAppIntroFlag("skipped", storage)).toBe(true);
    expect(readAppIntroFlag(storage)).toBe("skipped");
  });

  test("ignora valor desconhecido ou adulterado", () => {
    expect(
      readAppIntroFlag(
        memoryStorage({ [APP_INTRO_STORAGE_KEY]: "qualquer coisa" }),
      ),
    ).toBeNull();
    expect(parseAppIntroFlag("<script>")).toBeNull();
    expect(parseAppIntroFlag(undefined)).toBeNull();
  });

  test("armazenamento bloqueado: não lança, avisa que não gravou e lembra na memória", () => {
    expect(readAppIntroFlag(blockedStorage)).toBeNull();
    expect(writeAppIntroFlag("skipped", blockedStorage)).toBe(false);
    expect(readAppIntroFlag(blockedStorage)).toBe("skipped");
  });

  test("sem armazenamento nenhum (ambiente sem navegador): também não quebra", () => {
    expect(readAppIntroFlag(null)).toBeNull();
    expect(writeAppIntroFlag("done", null)).toBe(false);
    expect(readAppIntroFlag(null)).toBe("done");
  });
});
