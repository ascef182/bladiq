import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { requireTenantId } from "@/lib/tenant-context";
import { MAX_BOOKING_REFERENCE_PHOTOS } from "@/lib/media-upload-policy";
import { createBookingUploadToken } from "@/lib/booking-upload-token";

/**
 * BLQ-SEC-008 — grants de USO ÚNICO para enviar fotos de referência a uma
 * reserva por quem não tem sessão (cliente final do wizard público).
 *
 * - Um grant por foto: emitidos em lote junto com a reserva (no máximo
 *   MAX_BOOKING_REFERENCE_PHOTOS), então o teto de fotos vale já na emissão.
 * - O segredo (256 bits aleatórios) só existe na resposta que o cliente
 *   recebe; no banco fica o SHA-256. Vazamento de leitura do banco não
 *   entrega nenhum grant utilizável.
 * - Vinculado à reserva e à finalidade; expira em 15 minutos; o escopo de
 *   tenant (db + RLS + FK composta) impede o uso em outro negócio.
 * - O consumo é UM UPDATE condicional (usedAt IS NULL AND expiresAt > agora):
 *   atômico, então duas requisições simultâneas com o mesmo grant nunca
 *   passam as duas (replay e corrida).
 */
const GRANT_TTL_MS = 15 * 60 * 1000;
const PURPOSE = "BOOKING_REFERENCE" as const;

function hashGrant(grant: string): string {
  return createHash("sha256").update(grant).digest("hex");
}

export async function issueBookingUploadGrants(
  bookingId: string,
  count: number = MAX_BOOKING_REFERENCE_PHOTOS,
): Promise<{ grants: string[]; expiresAt: number }> {
  const organizationId = requireTenantId();
  const quantity = Math.min(
    Math.max(Math.trunc(count), 0),
    MAX_BOOKING_REFERENCE_PHOTOS,
  );
  const expiresAt = new Date(Date.now() + GRANT_TTL_MS);
  const grants = Array.from({ length: quantity }, () =>
    randomBytes(32).toString("base64url"),
  );
  if (quantity > 0) {
    await db.uploadGrant.createMany({
      data: grants.map((grant) => ({
        organizationId,
        bookingId,
        purpose: PURPOSE,
        tokenHash: hashGrant(grant),
        expiresAt,
      })),
    });
  }
  return { grants, expiresAt: expiresAt.getTime() };
}

/** Consome o grant. Verdadeiro só para a PRIMEIRA chamada válida; nunca lança por grant inválido. */
export async function consumeBookingUploadGrant(
  bookingId: string,
  grant: string,
): Promise<boolean> {
  if (!grant || grant.length > 128) return false;
  const now = new Date();
  const result = await db.uploadGrant.updateMany({
    where: {
      bookingId,
      purpose: PURPOSE,
      tokenHash: hashGrant(grant),
      usedAt: null,
      expiresAt: { gt: now },
    },
    data: { usedAt: now },
  });
  return result.count === 1;
}

/**
 * Tudo que o cliente anônimo precisa para enviar as fotos da reserva recém-criada:
 * o token assinado (barreira sem estado, amarrada ao bookingId) e um grant de uso
 * único por foto. A rota exige os dois.
 */
export async function issueBookingUpload(bookingId: string) {
  const { token, expiresAt } = createBookingUploadToken(bookingId);
  const { grants } = await issueBookingUploadGrants(bookingId);
  return { token, expiresAt, grants };
}

/**
 * Devolve um grant que acabou de ser consumido por uma requisição cuja foto NÃO
 * foi gravada (arquivo recusado pelo provedor, erro transitório, falha ao salvar o
 * anexo), para o cliente poder reenviar. Só reabre um grant já gasto e ainda
 * dentro do prazo; nunca estende a validade, então o uso total continua limitado
 * pelos 15 minutos e pelo teto de fotos. Nunca lança.
 */
export async function releaseBookingUploadGrant(
  bookingId: string,
  grant: string,
): Promise<void> {
  if (!grant || grant.length > 128) return;
  try {
    await db.uploadGrant.updateMany({
      where: {
        bookingId,
        purpose: PURPOSE,
        tokenHash: hashGrant(grant),
        usedAt: { not: null },
        expiresAt: { gt: new Date() },
      },
      data: { usedAt: null },
    });
  } catch {
    // Melhor esforço: se a devolução falhar, o grant fica gasto (falha segura).
  }
}
