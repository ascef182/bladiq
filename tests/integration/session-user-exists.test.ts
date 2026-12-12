import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { userExists } from "@/lib/services/session-user-service";

/**
 * Regressão do cadastro de negócio que estourava em `member_userId_fkey`:
 * a sessão fica no Redis (secondaryStorage) junto com o usuário, então ela
 * pode sobreviver a um banco recriado e apontar para um usuário que não
 * existe mais no Postgres. `userExists` é a checagem que o cadastro faz
 * antes de criar a organização.
 */

const userId = randomUUID();

beforeAll(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      name: "Sessão Válida",
      email: `sessao-${userId}@example.com`,
    },
  });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } });
});

describe("userExists", () => {
  test("devolve true para um usuário que existe no banco", async () => {
    expect(await userExists(userId)).toBe(true);
  });

  test("devolve false para o id de uma sessão antiga, de usuário que não existe mais", async () => {
    expect(await userExists(randomUUID())).toBe(false);
  });

  test("devolve false para id vazio, sem consultar o banco com lixo", async () => {
    expect(await userExists("")).toBe(false);
  });
});
