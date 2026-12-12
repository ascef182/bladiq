import type { OnboardingCategory } from "@/lib/business-categories";

/**
 * Catálogo do cadastro de negócio: grupos e especialidades que a pessoa
 * enxerga. Cada especialidade aponta para um valor do enum `BusinessCategory`
 * que já existe no banco, então nada muda para negócios antigos nem para o
 * diretório, o filtro do app e os ícones, que continuam lendo o enum.
 *
 * A especialidade em si ainda não é gravada: isso depende de uma coluna nova
 * (`Organization.subcategory`), aguardando aprovação da proposta técnica.
 */
export interface BusinessSubcategory {
  /** Chave estável, única no catálogo inteiro. Também é a chave das traduções. */
  key: string;
  /** Valor do enum gravado no banco quando esta especialidade é escolhida. */
  category: OnboardingCategory;
}

export interface BusinessGroup {
  key: BusinessGroupKey;
  subcategories: readonly BusinessSubcategory[];
}

export type BusinessGroupKey =
  | "hair"
  | "nails"
  | "face"
  | "body"
  | "pets"
  | "other";

export const BUSINESS_GROUPS: readonly BusinessGroup[] = [
  {
    key: "hair",
    subcategories: [
      { key: "barbershop", category: "BARBERSHOP" },
      { key: "hairSalon", category: "HAIR_SALON" },
      { key: "freelanceHairdresser", category: "HAIR_SALON" },
      { key: "coloring", category: "HAIR_SALON" },
    ],
  },
  {
    key: "nails",
    subcategories: [
      { key: "manicure", category: "NAIL_SALON" },
      { key: "nailDesigner", category: "NAIL_SALON" },
      { key: "nailExtension", category: "NAIL_SALON" },
    ],
  },
  {
    key: "face",
    subcategories: [
      { key: "eyebrows", category: "BEAUTY_SALON" },
      { key: "lashes", category: "BEAUTY_SALON" },
      { key: "makeup", category: "BEAUTY_SALON" },
    ],
  },
  {
    key: "body",
    subcategories: [
      { key: "aesthetics", category: "BEAUTY_SALON" },
      { key: "waxing", category: "BEAUTY_SALON" },
      { key: "massageSpa", category: "BEAUTY_SALON" },
      { key: "tanning", category: "BEAUTY_SALON" },
    ],
  },
  {
    key: "pets",
    subcategories: [
      { key: "petGrooming", category: "OTHER" },
      { key: "petAesthetics", category: "OTHER" },
    ],
  },
  {
    key: "other",
    subcategories: [
      { key: "tattooPiercing", category: "OTHER" },
      { key: "otherAppointments", category: "OTHER" },
    ],
  },
];

export function findGroup(
  groupKey: string | null | undefined,
): BusinessGroup | undefined {
  return BUSINESS_GROUPS.find((group) => group.key === groupKey);
}

/** Valor do enum correspondente à especialidade, ou `undefined` se a chave não existe. */
export function categoryForSubcategory(
  subcategoryKey: string | null | undefined,
): OnboardingCategory | undefined {
  for (const group of BUSINESS_GROUPS) {
    const found = group.subcategories.find((sub) => sub.key === subcategoryKey);
    if (found) return found.category;
  }
  return undefined;
}

/** Garante que a especialidade pertence ao grupo escolhido (evita combinação inválida). */
export function isSubcategoryOfGroup(
  groupKey: string | null | undefined,
  subcategoryKey: string | null | undefined,
): boolean {
  return Boolean(
    findGroup(groupKey)?.subcategories.some(
      (sub) => sub.key === subcategoryKey,
    ),
  );
}
