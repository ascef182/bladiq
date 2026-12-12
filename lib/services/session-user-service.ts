import { prisma } from "@/lib/prisma";

/**
 * A sessão do Better Auth fica no Redis (secondaryStorage) junto com o
 * usuário, sem consultar o Postgres. Se o banco for recriado e o Redis não,
 * a sessão continua "válida" apontando para um usuário que não existe mais,
 * e qualquer escrita com `userId` estoura em chave estrangeira. Quem cria
 * dados em nome do usuário confere antes com esta função.
 */
export async function userExists(userId: string): Promise<boolean> {
  if (!userId) return false;
  const count = await prisma.user.count({ where: { id: userId } });
  return count > 0;
}
