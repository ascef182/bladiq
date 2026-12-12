import { normalizeCep } from "@/lib/br/cep";
import { isSubcategoryOfGroup } from "@/lib/business-taxonomy";
import { isSlugAllowedForSignup } from "@/lib/tenant-host";

/**
 * Validação do cadastro de negócio no navegador, só para dar resposta rápida
 * em português. O servidor continua sendo a fonte da verdade
 * (create-organization.schema.ts): nada aqui substitui aquela checagem.
 * Cada função devolve a chave da mensagem (`onboarding.errors.*`), não o texto.
 */
export type OnboardingErrorKey =
  | "nameRequired"
  | "subcategoryRequired"
  | "postalCodeInvalid"
  | "cityRequired"
  | "addressRequired"
  | "slugInvalid"
  | "slugReserved"
  | "phoneInvalid"
  | "emailInvalid"
  | "dpaRequired";

export type StepErrors<Field extends string> = Partial<
  Record<Field, OnboardingErrorKey>
>;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateBusinessStep(input: {
  name: string;
  groupKey: string | null;
  subcategoryKey: string | null;
}): StepErrors<"name" | "subcategory"> {
  const errors: StepErrors<"name" | "subcategory"> = {};
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) errors.name = "nameRequired";
  if (!isSubcategoryOfGroup(input.groupKey, input.subcategoryKey))
    errors.subcategory = "subcategoryRequired";
  return errors;
}

export function validateLocationStep(input: {
  postalCode: string;
  city: string;
  addressLine1: string;
  slug: string;
}): StepErrors<"postalCode" | "city" | "addressLine1" | "slug"> {
  const errors: StepErrors<"postalCode" | "city" | "addressLine1" | "slug"> =
    {};
  if (!normalizeCep(input.postalCode)) errors.postalCode = "postalCodeInvalid";
  if (input.city.trim().length < 2) errors.city = "cityRequired";
  if (input.addressLine1.trim().length < 3)
    errors.addressLine1 = "addressRequired";
  if (
    input.slug.length < 3 ||
    input.slug.length > 40 ||
    !SLUG_PATTERN.test(input.slug)
  ) {
    errors.slug = "slugInvalid";
  } else if (!isSlugAllowedForSignup(input.slug)) {
    errors.slug = "slugReserved";
  }
  return errors;
}

/** Telefone brasileiro: 10 ou 11 dígitos, com ou sem o 55 do país na frente. */
export function isValidBrazilianPhone(raw: string): boolean {
  let digits = raw.replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55"))
    digits = digits.slice(2);
  return digits.length === 10 || digits.length === 11;
}

export function validateDetailsStep(input: {
  phone: string;
  contactEmail: string;
  dpaAccepted: boolean;
}): StepErrors<"phone" | "contactEmail" | "dpaAccepted"> {
  const errors: StepErrors<"phone" | "contactEmail" | "dpaAccepted"> = {};
  const phone = input.phone.trim();
  const email = input.contactEmail.trim();
  if (phone && !isValidBrazilianPhone(phone)) errors.phone = "phoneInvalid";
  if (email && (email.length > 254 || !EMAIL_PATTERN.test(email)))
    errors.contactEmail = "emailInvalid";
  if (!input.dpaAccepted) errors.dpaAccepted = "dpaRequired";
  return errors;
}

/** Endereço da página sugerido a partir do nome: sem acento, minúsculo, hífens entre palavras. */
export function slugFromName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/**
 * Limpeza enquanto a pessoa digita o endereço da página. Mantém o hífen no
 * fim, senão não dá para digitar "meu-salao" (o hífen sumiria antes da
 * próxima letra); `slugFromName` tira as pontas na hora de validar e enviar.
 */
export function sanitizeSlugInput(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40);
}
