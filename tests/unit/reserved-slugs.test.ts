import { describe, expect, test } from "vitest";
import { createOrganizationInputSchema } from "@/app/_actions/create-organization.schema";
import { isSlugAllowedForSignup } from "@/lib/tenant-host";

/**
 * O cookie de sessão vale em todos os subdomínios. Se o dono pudesse escolher
 * "login" ou "suporte", teria um endereço com cara de oficial dentro do nosso
 * domínio, ideal para golpe. Esses nomes ficam reservados no cadastro.
 */

function slugIssues(slug: string) {
  const result = createOrganizationInputSchema.safeParse({ slug });
  return result.success ? [] : result.error.issues.filter((issue) => issue.path[0] === "slug");
}

describe("nomes de negócio reservados no cadastro", () => {
  test.each([
    "www", "app", "api", "admin",
    "login", "signin", "sign-in", "signup", "auth", "account", "conta", "entrar",
    "secure", "seguro", "seguranca", "security",
    "support", "suporte", "help", "ajuda",
    "billing", "pay", "pagamento", "pagamentos", "payments", "checkout",
    "mail", "email", "status", "dashboard", "painel", "superadmin", "staff",
    "bladiq", "stripe", "google",
  ])("recusa %s", (slug) => {
    expect(isSlugAllowedForSignup(slug)).toBe(false);
    expect(slugIssues(slug).length).toBeGreaterThan(0);
  });

  test("recusa nomes que se passam pela marca", () => {
    expect(isSlugAllowedForSignup("bladiq-oficial")).toBe(false);
    expect(isSlugAllowedForSignup("suporte-bladiq")).toBe(false);
  });

  test("aceita nome comum de negócio", () => {
    expect(isSlugAllowedForSignup("barbearia-do-ze")).toBe(true);
    expect(isSlugAllowedForSignup("studio-ana-lima")).toBe(true);
    expect(slugIssues("barbearia-do-ze")).toEqual([]);
  });
});
