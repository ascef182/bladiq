import { createHash } from "node:crypto";
import { checkRateLimit } from "@/lib/rate-limit";

export const INVITE_LIMIT_MESSAGE =
  "Muitos convites enviados. Tente novamente mais tarde.";

const PER_ADDRESS = { windowSeconds: 24 * 60 * 60, max: 3 };
const PER_ORGANIZATION = { windowSeconds: 60 * 60, max: 20 };

/** Impede usar o convite de equipe para lotar a caixa de e-mail de alguém. */
export async function isInviteAllowed(
  organizationId: string,
  email: string,
): Promise<boolean> {
  // Só o hash vai para a chave: o Redis e o log não precisam do endereço.
  const address = createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex");
  const perAddress = await checkRateLimit(
    `invite:${organizationId}:${address}`,
    PER_ADDRESS,
  );
  if (!perAddress.allowed) return false;
  const perOrganization = await checkRateLimit(
    `invite:${organizationId}`,
    PER_ORGANIZATION,
  );
  return perOrganization.allowed;
}
