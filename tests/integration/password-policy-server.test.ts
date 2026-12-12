import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, test } from "vitest";
import { APIError } from "better-auth/api";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** O servidor recusa senha fraca em qualquer caminho, mesmo que a tela seja burlada. */

const STRONG = "k7#Rw9!pQz2@mN4x";
const emails: string[] = [];
const newEmail = () => {
  const email = `senha-${randomUUID().slice(0, 8)}@example.com`;
  emails.push(email);
  return email;
};

afterAll(async () => {
  await prisma.account.deleteMany({ where: { user: { email: { in: emails } } } });
  await prisma.session.deleteMany({ where: { user: { email: { in: emails } } } });
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  await prisma.$disconnect();
});

/** Chamada direta à API: recusa vira APIError; sucesso devolve a Response. */
async function outcome(call: () => Promise<Response>): Promise<{ status: number; code?: string; response?: Response }> {
  try {
    const response = await call();
    return { status: response.status, response };
  } catch (error) {
    if (error instanceof APIError) return { status: error.statusCode, code: (error.body as { code?: string })?.code };
    throw error;
  }
}

const signUp = (email: string, password: string) =>
  outcome(() => auth.api.signUpEmail({ body: { email, password, name: "Teste Senha" }, asResponse: true }));

describe("senha no cadastro", () => {
  test("recusa 11 caracteres", async () => {
    const result = await signUp(newEmail(), "Ab3$efgh!jk");
    expect(result).toMatchObject({ status: 400, code: "PASSWORD_TOO_SHORT" });
  });

  test.each(["Password123456", "senha1234567", "123456789012"])("recusa senha comum %s", async (password) => {
    expect(await signUp(newEmail(), password)).toMatchObject({ status: 400, code: "PASSWORD_TOO_COMMON" });
  });

  test("recusa senha com a parte local do e-mail", async () => {
    const email = `maria.silva${randomUUID().slice(0, 4)}@example.com`;
    emails.push(email);
    expect(await signUp(email, `${email.split("@")[0]}-Zx9!`)).toMatchObject({
      status: 400,
      code: "PASSWORD_CONTAINS_EMAIL",
    });
  });

  test("aceita senha forte", async () => {
    expect((await signUp(newEmail(), STRONG)).status).toBe(200);
  });
});

describe("senha na troca", () => {
  test("recusa trocar para senha fraca e aceita para forte", async () => {
    const email = newEmail();
    const created = await signUp(email, STRONG);
    const cookie = (created.response?.headers.getSetCookie?.() ?? []).map((value) => value.split(";")[0]).join("; ");
    const headers = new Headers({ cookie });

    const change = (newPassword: string) =>
      outcome(() => auth.api.changePassword({ body: { currentPassword: STRONG, newPassword }, headers, asResponse: true }));

    expect(await change("Password123456")).toMatchObject({ status: 400, code: "PASSWORD_TOO_COMMON" });
    expect((await change("nT4$vB8@kL3!qW6e")).status).toBe(200);
  });
});
