import { db } from "@/lib/db";
import { requireTenantId } from "@/lib/tenant-context";
import { getOrganizationById } from "@/lib/services/organization-service";
import { getResolvedRules } from "@/lib/services/settings-service";
import { requiresOnlinePayment } from "@/lib/rules/policies/payment-mode";
import { verifyWaitlistClaimToken } from "@/lib/waitlist-claim-token";

/**
 * Consulta (sem reservar) a vaga do link enviado a quem não tem conta. Exige
 * token válido, dentro do prazo, da oferta VIGENTE e do estabelecimento do
 * host; qualquer falha devolve null. Não expõe dados do cliente.
 */
export async function getGuestWaitlistOffer(input: {
  waitlistEntryId: string;
  expiresAt: number;
  token: string;
}) {
  const { waitlistEntryId, expiresAt, token } = input;
  if (!verifyWaitlistClaimToken(waitlistEntryId, expiresAt, token)) return null;
  const entry = await db.waitlistEntry.findUnique({
    where: { id: waitlistEntryId },
    include: { service: true },
  });
  if (
    !entry ||
    entry.organizationId !== requireTenantId() ||
    entry.status !== "NOTIFIED" ||
    entry.notifyExpiresAt?.getTime() !== expiresAt ||
    !entry.offeredStartAt ||
    !entry.offeredStaffId
  ) {
    return null;
  }
  const [organization, staff, rules] = await Promise.all([
    getOrganizationById(entry.organizationId),
    db.staff.findUnique({ where: { id: entry.offeredStaffId } }),
    getResolvedRules(),
  ]);
  if (!organization || !staff) return null;
  return {
    organizationName: organization.name,
    timezone: organization.timezone,
    locale: organization.defaultLocale,
    serviceName: entry.service.name,
    staffName: staff.displayName,
    startAt: entry.offeredStartAt,
    claimUntil: entry.notifyExpiresAt,
    requiresPayment: requiresOnlinePayment(
      entry.service.paymentMode,
      rules.paymentMode,
    ),
  };
}
