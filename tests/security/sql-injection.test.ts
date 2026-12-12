import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { APIError } from "better-auth/api";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/tenant-context";
import { findOrCreateGuestCustomer } from "@/lib/services/customer-service";

/**
 * Prova (e não suposição) de que texto de injeção SQL é tratado como dado:
 * nenhuma tabela some, nenhuma linha extra aparece, nada demora por causa de
 * `pg_sleep` e o texto é gravado exatamente como foi enviado.
 */

const PAYLOADS = [
  "' OR '1'='1",
  "'; DROP TABLE \"user\"; --",
  "admin'--",
  "' UNION SELECT id, email FROM \"user\" --",
  "1; SELECT pg_sleep(5) --",
  "\" OR \"\"=\"",
  "x'); DELETE FROM service; --",
];
const STRONG = "k7#Rw9!pQz2@mN4x";
const SLOW_MS = 3000;

const tenant = randomUUID();
const createdEmails: string[] = [];

beforeAll(async () => {
  await prisma.organization.create({ data: { id: tenant, name: "Injeção", slug: `inj-${tenant.slice(0, 8)}` } });
});

afterAll(async () => {
  await runWithTenant(tenant, () => db.customer.deleteMany({}));
  await prisma.account.deleteMany({ where: { user: { email: { in: createdEmails } } } });
  await prisma.session.deleteMany({ where: { user: { email: { in: createdEmails } } } });
  await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
  await prisma.organization.deleteMany({ where: { id: tenant } });
  await prisma.$disconnect();
});

async function statusOf(call: () => Promise<Response>): Promise<number> {
  try {
    return (await call()).status;
  } catch (error) {
    if (error instanceof APIError) return error.statusCode;
    throw error;
  }
}

describe("injeção SQL é tratada como dado", () => {
  test.each(PAYLOADS)("login com e-mail e senha maliciosos nunca entra nem dá erro 500: %s", async (payload) => {
    const started = Date.now();
    const status = await statusOf(() =>
      auth.api.signInEmail({ body: { email: payload, password: payload }, asResponse: true }),
    );
    expect(status).toBeGreaterThanOrEqual(400);
    expect(status).toBeLessThan(500);
    expect(Date.now() - started).toBeLessThan(SLOW_MS);
  });

  test.each(PAYLOADS)("o nome com injeção é gravado como texto puro: %s", async (payload) => {
    const email = `inj-${randomUUID().slice(0, 8)}@example.com`;
    createdEmails.push(email);
    const status = await statusOf(() =>
      auth.api.signUpEmail({ body: { email, password: STRONG, name: payload }, asResponse: true }),
    );
    expect(status).toBe(200);

    const saved = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(saved.name).toBe(payload);
    // Só o usuário criado: o texto não casou com nenhuma outra linha.
    expect(await prisma.user.count({ where: { email } })).toBe(1);
  });

  test.each(PAYLOADS)("cadastro de cliente convidado com injeção grava só dados: %s", async (payload) => {
    const email = `conv-${randomUUID().slice(0, 8)}@example.com`;
    const customer = await runWithTenant(tenant, () =>
      findOrCreateGuestCustomer({ name: payload, email, phone: payload.slice(0, 20) }),
    );
    expect(customer.name).toBe(payload);
    const total = await runWithTenant(tenant, () => db.customer.count());
    expect(total).toBeGreaterThan(0);
  });

  test.each(PAYLOADS)("negócio com identificador malicioso não vê nem apaga nada: %s", async (payload) => {
    const started = Date.now();
    // Um identificador inválido pode ser recusado ou devolver vazio; nunca executar o texto.
    const rows = await runWithTenant(payload, () => db.service.findMany()).catch(() => []);
    expect(rows).toEqual([]);
    expect(Date.now() - started).toBeLessThan(SLOW_MS);
    // O negócio de teste continua lá: nada foi apagado pelo texto enviado.
    expect(await prisma.organization.findUnique({ where: { id: tenant } })).not.toBeNull();
  });

  test("as tabelas continuam intactas depois de tudo", async () => {
    expect(await prisma.user.count()).toBeGreaterThan(0);
    expect(await prisma.organization.count()).toBeGreaterThan(0);
    await expect(prisma.service.count()).resolves.toBeGreaterThanOrEqual(0);
  });
});
