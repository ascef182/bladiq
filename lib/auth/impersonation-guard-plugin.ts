import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { logAuditEvent } from "@/lib/services/audit-service";
import { runWithPlatformScope } from "@/lib/tenant-context";

export const IMPERSONATION_REASON_MIN_LENGTH = 10;
export const IMPERSONATION_REASON_MAX_LENGTH = 500;

/**
 * Personificar outra conta é o maior poder da plataforma. O plugin admin do
 * Better Auth deixa qualquer super admin fazer isso sem dar motivo e sem rastro.
 * Este plugin exige justificativa escrita e registra na auditoria quem pediu,
 * qual conta e por quê. Vale para chamadas diretas à API, não só para a tela.
 * Só registra quando quem chama é super admin, para não gerar ruído com tentativas de outros.
 */
export function impersonationGuard() {
  return {
    id: "impersonation-guard",
    hooks: {
      before: [
        {
          matcher: (ctx: { path?: string }) => ctx.path === "/admin/impersonate-user",
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx);
            if (session?.user.role !== "superadmin") return; // o plugin admin recusa com 403

            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const reason = typeof body.reason === "string" ? body.reason.trim() : "";
            if (reason.length < IMPERSONATION_REASON_MIN_LENGTH || reason.length > IMPERSONATION_REASON_MAX_LENGTH) {
              throw new APIError("BAD_REQUEST", {
                code: "IMPERSONATION_REASON_REQUIRED",
                message: `Informe o motivo da personificação (${IMPERSONATION_REASON_MIN_LENGTH} a ${IMPERSONATION_REASON_MAX_LENGTH} caracteres).`,
              });
            }

            await runWithPlatformScope(() =>
              logAuditEvent({
                entity: "User",
                entityId: typeof body.userId === "string" ? body.userId : undefined,
                action: "IMPERSONATION_REQUESTED",
                actorId: session.user.id,
                metadata: { reason },
              }),
            );
          }),
        },
        {
          matcher: (ctx: { path?: string }) => ctx.path === "/admin/stop-impersonating",
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx);
            const impersonatedBy = (session?.session as { impersonatedBy?: string | null } | undefined)?.impersonatedBy;
            if (!session || !impersonatedBy) return;
            await runWithPlatformScope(() =>
              logAuditEvent({
                entity: "User",
                entityId: session.user.id,
                action: "IMPERSONATION_ENDED",
                actorId: impersonatedBy,
                metadata: {},
              }),
            );
          }),
        },
      ],
    },
  };
}
