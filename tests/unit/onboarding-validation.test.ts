import { describe, expect, test } from "vitest";
import {
  isValidBrazilianPhone,
  sanitizeSlugInput,
  slugFromName,
  validateBusinessStep,
  validateDetailsStep,
  validateLocationStep,
} from "@/lib/onboarding-validation";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

describe("passo 1: negócio e categoria", () => {
  test("aceita nome e especialidade do grupo escolhido", () => {
    expect(
      validateBusinessStep({
        name: "Barbearia do Zé",
        groupKey: "hair",
        subcategoryKey: "barbershop",
      }),
    ).toEqual({});
  });

  test("pede nome e especialidade quando vazios", () => {
    expect(
      validateBusinessStep({
        name: "  ",
        groupKey: null,
        subcategoryKey: null,
      }),
    ).toEqual({
      name: "nameRequired",
      subcategory: "subcategoryRequired",
    });
  });

  test("recusa especialidade que não pertence ao grupo", () => {
    expect(
      validateBusinessStep({
        name: "Studio",
        groupKey: "nails",
        subcategoryKey: "barbershop",
      }).subcategory,
    ).toBe("subcategoryRequired");
  });

  test("recusa nome acima de 80 caracteres, o limite do servidor", () => {
    expect(
      validateBusinessStep({
        name: "a".repeat(81),
        groupKey: "hair",
        subcategoryKey: "barbershop",
      }).name,
    ).toBe("nameRequired");
  });
});

describe("passo 2: localização e endereço da página", () => {
  const ok = {
    postalCode: "01310-100",
    city: "São Paulo",
    addressLine1: "Av. Paulista, 1000",
    slug: "barbearia-do-ze",
  };

  test("aceita dados corretos", () => {
    expect(validateLocationStep(ok)).toEqual({});
  });

  test.each(["", "123", "0131010", "abcdefgh"])(
    "recusa CEP %j",
    (postalCode) => {
      expect(validateLocationStep({ ...ok, postalCode }).postalCode).toBe(
        "postalCodeInvalid",
      );
    },
  );

  test.each(["ab", "-abc", "abc-", "ab--cd", "Abc", "a b c", "a".repeat(41)])(
    "recusa endereço de página %j",
    (slug) => {
      expect(validateLocationStep({ ...ok, slug }).slug).toBe("slugInvalid");
    },
  );

  test.each(["www", "admin", "bladiq-pagamentos"])(
    "recusa nome reservado %s",
    (slug) => {
      expect(validateLocationStep({ ...ok, slug }).slug).toBe("slugReserved");
    },
  );

  test("pede cidade e rua", () => {
    expect(
      validateLocationStep({ ...ok, city: "", addressLine1: "A" }),
    ).toMatchObject({
      city: "cityRequired",
      addressLine1: "addressRequired",
    });
  });
});

describe("passo 3: contatos e aceite", () => {
  test("telefone e e-mail são opcionais, o aceite não", () => {
    expect(
      validateDetailsStep({ phone: "", contactEmail: "", dpaAccepted: true }),
    ).toEqual({});
    expect(
      validateDetailsStep({ phone: "", contactEmail: "", dpaAccepted: false }),
    ).toEqual({ dpaAccepted: "dpaRequired" });
  });

  test.each([
    "(11) 91234-5678",
    "11912345678",
    "1132345678",
    "+55 11 91234-5678",
    "5511912345678",
  ])("aceita telefone %s", (phone) => {
    expect(isValidBrazilianPhone(phone)).toBe(true);
  });

  test.each(["123", "(11) 1234", "abcdefghijk", "991234567890123"])(
    "recusa telefone %s",
    (phone) => {
      expect(isValidBrazilianPhone(phone)).toBe(false);
      expect(
        validateDetailsStep({ phone, contactEmail: "", dpaAccepted: true })
          .phone,
      ).toBe("phoneInvalid");
    },
  );

  test.each(["contato@", "contato", "@x.com", "a b@x.com", "a@b"])(
    "recusa e-mail %s",
    (contactEmail) => {
      expect(
        validateDetailsStep({ phone: "", contactEmail, dpaAccepted: true })
          .contactEmail,
      ).toBe("emailInvalid");
    },
  );

  test("aceita e-mail válido", () => {
    expect(
      validateDetailsStep({
        phone: "",
        contactEmail: "contato@barbeariadoze.com",
        dpaAccepted: true,
      }),
    ).toEqual({});
  });
});

describe("endereço da página", () => {
  test("sugere o endereço a partir do nome, sem acento nem pontas soltas", () => {
    expect(slugFromName("Barbearia do Zé")).toBe("barbearia-do-ze");
    expect(slugFromName("  Studio Aurora & Cia!  ")).toBe("studio-aurora-cia");
    expect(slugFromName("Salão da Ânia — Centro")).toBe("salao-da-ania-centro");
    expect(slugFromName("!!!")).toBe("");
    expect(slugFromName("a".repeat(60))).toHaveLength(40);
  });

  test("durante a digitação mantém o hífen do fim, mas nunca no começo nem repetido", () => {
    expect(sanitizeSlugInput("meu-")).toBe("meu-");
    expect(sanitizeSlugInput("Meu Salão")).toBe("meu-salao");
    expect(sanitizeSlugInput("--a--b")).toBe("a-b");
    expect(sanitizeSlugInput("a_b.c")).toBe("a-b-c");
  });
});

describe("mensagens de erro", () => {
  const KEYS = [
    "nameRequired",
    "subcategoryRequired",
    "postalCodeInvalid",
    "cityRequired",
    "addressRequired",
    "slugInvalid",
    "slugReserved",
    "phoneInvalid",
    "emailInvalid",
    "dpaRequired",
  ];

  test.each(KEYS)("a chave %s existe em português e inglês", (key) => {
    for (const [lang, messages] of [
      ["pt", pt],
      ["en", en],
    ] as const) {
      const text = (messages.onboarding.errors as Record<string, string>)[key];
      expect(text, `${lang} ${key}`).toMatch(/\S{3,}/);
    }
  });
});
