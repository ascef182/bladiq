import { listAllReferrals } from "@/lib/services/referral-service";
import { requireSuperadmin } from "../_lib/require-superadmin";
import { MarkConvertedButton } from "./mark-converted-button";

// Ferramenta interna pro pedido informal de indicação (idea #79,
// docs/marketing/plan.md §7, Move 1) — só isto: lista + marcar convertido à
// mão. Sem dashboard de tracking/comissão por tenant: isso é o programa
// formal (idea #137, Q3+), fora de escopo até existir base retida.
const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export default async function SuperadminReferralsPage() {
  const session = await requireSuperadmin();
  // O layout mostra o aviso de 2FA, mas não é fronteira de dado: a página recusa sozinha.
  if (!session.user.twoFactorEnabled) return null;
  const referrals = await listAllReferrals();

  return (
    <section>
      <p className="text-sm font-medium text-[var(--fy-text)]">Plataforma</p>
      <h1 className="text-[34px] leading-tight font-semibold tracking-[-0.03em]">
        Indicações ({referrals.length})
      </h1>
      <div className="bg-card mt-6 overflow-x-auto rounded-[20px] shadow-[var(--fy-shadow)]">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs font-medium tracking-[0.04em] text-[var(--fy-faint)] uppercase">
            <tr>
              <th className="p-2">Indicou</th>
              <th className="p-2">Indicado</th>
              <th className="p-2">Código</th>
              <th className="p-2">Data</th>
              <th className="p-2">Convertido em</th>
              <th className="p-2"></th>
            </tr>
          </thead>
          <tbody>
            {referrals.map((referral) => (
              <tr key={referral.id} className="border-t">
                <td className="p-2">{referral.referrerOrganization.name}</td>
                <td className="p-2">{referral.referredOrganization.name}</td>
                <td className="p-2 font-mono">{referral.code}</td>
                <td className="p-2">{dateFormat.format(referral.createdAt)}</td>
                <td className="p-2">
                  {referral.convertedAt
                    ? dateFormat.format(referral.convertedAt)
                    : "—"}
                </td>
                <td className="p-2">
                  {!referral.convertedAt && (
                    <MarkConvertedButton referralId={referral.id} />
                  )}
                </td>
              </tr>
            ))}
            {referrals.length === 0 && (
              <tr>
                <td className="text-muted-foreground p-2" colSpan={6}>
                  Nenhuma indicação registrada ainda.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
