import { describe, expect, test } from "vitest";
import { ONBOARDING_CATEGORIES } from "@/lib/business-categories";
import {
  BUSINESS_GROUPS,
  categoryForSubcategory,
  findGroup,
  isSubcategoryOfGroup,
} from "@/lib/business-taxonomy";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

const ALL_SUBCATEGORIES = BUSINESS_GROUPS.flatMap(
  (group) => group.subcategories,
);

describe("catálogo de grupos e especialidades do cadastro", () => {
  test("toda especialidade aponta para uma categoria que o cadastro aceita no servidor", () => {
    for (const sub of ALL_SUBCATEGORIES) {
      expect(ONBOARDING_CATEGORIES, `${sub.key} → ${sub.category}`).toContain(
        sub.category,
      );
    }
  });

  test("as chaves das especialidades são únicas no catálogo inteiro", () => {
    const keys = ALL_SUBCATEGORIES.map((sub) => sub.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("cada grupo tem ao menos uma especialidade", () => {
    for (const group of BUSINESS_GROUPS)
      expect(group.subcategories.length).toBeGreaterThan(0);
  });

  test("toda categoria oferecida no cadastro continua alcançável por alguma especialidade", () => {
    const reachable = new Set(ALL_SUBCATEGORIES.map((sub) => sub.category));
    for (const category of ONBOARDING_CATEGORIES)
      expect(reachable, category).toContain(category);
  });

  test("grupos e especialidades têm nome nos dois idiomas, sem cair na própria chave", () => {
    for (const [lang, messages] of [
      ["pt", pt],
      ["en", en],
    ] as const) {
      const taxonomy = messages.businessTaxonomy as {
        groups: Record<string, { title: string; hint: string }>;
        subcategories: Record<string, string>;
      };
      for (const group of BUSINESS_GROUPS) {
        const entry = taxonomy.groups[group.key];
        expect(entry?.title, `${lang} grupo ${group.key}`).toMatch(/\S{3,}/);
        expect(entry?.hint, `${lang} dica ${group.key}`).toMatch(/\S{3,}/);
        expect(entry?.title).not.toBe(group.key);
      }
      for (const sub of ALL_SUBCATEGORIES) {
        const label = taxonomy.subcategories[sub.key];
        expect(label, `${lang} especialidade ${sub.key}`).toMatch(/\S{3,}/);
        expect(label).not.toBe(sub.key);
      }
    }
  });

  test("categoryForSubcategory devolve o enum e ignora chaves desconhecidas", () => {
    expect(categoryForSubcategory("barbershop")).toBe("BARBERSHOP");
    expect(categoryForSubcategory("manicure")).toBe("NAIL_SALON");
    expect(categoryForSubcategory("tattooPiercing")).toBe("OTHER");
    expect(categoryForSubcategory("medico")).toBeUndefined();
    expect(categoryForSubcategory(null)).toBeUndefined();
  });

  test("não oferece segmentos de saúde regulada nem de obras", () => {
    const allKeys = [
      ...BUSINESS_GROUPS.map((g) => g.key),
      ...ALL_SUBCATEGORIES.map((s) => s.key),
    ]
      .join(" ")
      .toLowerCase();
    for (const forbidden of [
      "medical",
      "dental",
      "electrician",
      "construction",
      "clinic",
    ]) {
      expect(allKeys).not.toContain(forbidden);
    }
  });

  test("isSubcategoryOfGroup rejeita especialidade de outro grupo", () => {
    expect(isSubcategoryOfGroup("hair", "barbershop")).toBe(true);
    expect(isSubcategoryOfGroup("nails", "barbershop")).toBe(false);
    expect(isSubcategoryOfGroup("inexistente", "barbershop")).toBe(false);
    expect(findGroup("pets")?.subcategories.map((s) => s.key)).toEqual([
      "petGrooming",
      "petAesthetics",
    ]);
  });
});
