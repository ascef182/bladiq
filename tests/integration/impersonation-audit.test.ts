import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { APIError } from "better-auth/api";
import { hashPassword } from "better-auth/crypto";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Personificar outra conta é o maior poder da plataforma. Exige justificativa
 * escrita e deixa rastro de auditoria de quem entrou, em qual conta e por quê.
 * Vale para qualquer chamada à API, não só para a tela.
 */

const PASSWORD = "k7#Rw9!pQz2@mN4x";
const suffix = randomUUID().slice(0, 8);
const adminId = randomUUID();
const commonId = randomUUID();
const targetId = randomUUID();
const adminEmail = `admin-${suffix}@example.com`;
const commonEmail = `comum-${suffix}@example.com`;
// Cliente de dono do banco: a auditoria é só de inserção para a aplicação, então ler e limpar exige o dono.
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const REASON = "Cliente pediu ajuda com pagamento recusado (chamado 1234)";

async function createUser(id: string, email: string, role: string | null) {
  await prisma.user.create({ data: { id, name: "Pessoa Teste", email, emailVerified: true, role } });
  await prisma.account.create({
    data: { id: randomUUID(), userId: id, providerId: "credential", accountId: id, password: await hashPassword(PASSWORD) },
  });
}

/** Entra e devolve só o cabeçalho de cookie, como o navegador faria. */
async function sessionHeaders(email: string): Promise<Headers> {
  const response = await auth.api.signInEmail({ body: { email, password: PASSWORD }, asResponse: true });
  const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
  return new Headers({ cookie: cookies });
}

async function impersonate(headers: Headers, body: Record<string, unknown>) {
  try {
    const response = await auth.api.impersonateUser({ body: body as { userId: string }, headers, asResponse: true });
    return { status: response.status, code: undefined as string | undefined };
  } catch (error) {
    if (error instanceof APIError) return { status: error.statusCode, code: (error.body as { code?: string })?.code };
    throw error;
  }
}

const auditRows = () =>
  owner.auditLog.findMany({ where: { entity: "User", entityId: targetId, action: { startsWith: "IMPERSONATION" } } });

beforeAll(async () => {
  await createUser(adminId, adminEmail, "superadmin");
  await createUser(commonId, commonEmail, null);
  await createUser(targetId, `alvo-${suffix}@example.com`, null);
});

afterAll(async () => {
  await owner.auditLog.deleteMany({ where: { entityId: targetId } });
  await prisma.session.deleteMany({ where: { userId: { in: [adminId, commonId, targetId] } } });
  await prisma.account.deleteMany({ where: { userId: { in: [adminId, commonId, targetId] } } });
  await prisma.user.deleteMany({ where: { id: { in: [adminId, commonId, targetId] } } });
  await owner.$disconnect();
  await prisma.$disconnect();
});

describe("personificação exige justificativa e deixa rastro", () => {
  test("sem justificativa: recusada, sem rastro e sem sessão da conta alvo", async () => {
    const headers = await sessionHeaders(adminEmail);
    const result = await impersonate(headers, { userId: targetId });
    expect(result).toEqual({ status: 400, code: "IMPERSONATION_REASON_REQUIRED" });
    expect(await auditRows()).toEqual([]);
    expect(await prisma.session.count({ where: { userId: targetId } })).toBe(0);
  });

  test("justificativa curta demais: recusada", async () => {
    const headers = await sessionHeaders(adminEmail);
    const result = await impersonate(headers, { userId: targetId, reason: "teste" });
    expect(result).toEqual({ status: 400, code: "IMPERSONATION_REASON_REQUIRED" });
    expect(await auditRows()).toEqual([]);
  });

  test("com justificativa: funciona e registra quem, qual conta e o motivo", async () => {
    const headers = await sessionHeaders(adminEmail);
    const result = await impersonate(headers, { userId: targetId, reason: REASON });
    expect(result.status).toBe(200);

    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "IMPERSONATION_REQUESTED", actorId: adminId, entityId: targetId });
    expect(rows[0]!.metadata).toEqual({ reason: REASON });
  });

  test("quem não é super admin é recusado e não deixa rastro de personificação", async () => {
    await owner.auditLog.deleteMany({ where: { entityId: targetId } });
    const headers = await sessionHeaders(commonEmail);
    const result = await impersonate(headers, { userId: targetId, reason: REASON });
    expect(result.status).toBe(403);
    expect(await auditRows()).toEqual([]);
  });
});
