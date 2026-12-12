import { PLAN_DISPLAY_NAMES } from "@/lib/billing/plan-limits";
import type { PlatformOverview } from "@/lib/services/platform-admin-service";

// Área interna, single-locale (pt-BR), sem next-intl (mesmo precedente do resto de /superadmin).

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const integer = new Intl.NumberFormat("pt-BR");

function money(cents: number): string {
  return brl.format(cents / 100);
}

function Card({
  title,
  value,
  hint,
  tone = "default",
}: {
  title: string;
  value: string;
  hint?: string;
  tone?: "default" | "warning";
}) {
  return (
    <div className="bg-card flex min-w-0 flex-col gap-1.5 rounded-[20px] p-5 shadow-[var(--fy-shadow)]">
      <span className="text-muted-foreground text-[13px] font-medium">
        {title}
      </span>
      <span
        className={
          tone === "warning"
            ? "text-[28px] leading-tight font-semibold tracking-[-0.03em] text-[var(--fy-amber)]"
            : "text-[28px] leading-tight font-semibold tracking-[-0.03em]"
        }
      >
        {value}
      </span>
      {hint ? (
        <span className="text-xs leading-5 text-[var(--fy-faint)]">{hint}</span>
      ) : null}
    </div>
  );
}

function Group({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title}>
      <h2 className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
      {note ? (
        <p className="text-muted-foreground mt-1 max-w-3xl text-[13px] leading-5">
          {note}
        </p>
      ) : null}
      <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {children}
      </div>
    </section>
  );
}

export function OverviewCards({ overview }: { overview: PlatformOverview }) {
  const { subscriptions, connect, growth, usage, onlineVolume } = overview;
  const byPlan = Object.entries(subscriptions.activeByPlan)
    .map(
      ([plan, count]) =>
        `${PLAN_DISPLAY_NAMES[plan as keyof typeof PLAN_DISPLAY_NAMES]}: ${count}`,
    )
    .join(" · ");

  return (
    <div className="flex flex-col gap-9">
      <Group
        title="Assinaturas"
        note="Situação de cobrança dos negócios cadastrados."
      >
        <Card
          title="Assinando (ativas)"
          value={integer.format(subscriptions.active)}
          hint={byPlan || "Nenhuma ainda"}
        />
        <Card
          title="Em período de teste"
          value={integer.format(subscriptions.trialing)}
          hint={`${integer.format(subscriptions.trialEndingSoon)} terminam em até 7 dias`}
        />
        <Card
          title="Em atraso"
          value={integer.format(subscriptions.pastDue)}
          tone={subscriptions.pastDue > 0 ? "warning" : "default"}
        />
        <Card
          title="Cancelados"
          value={integer.format(subscriptions.canceled)}
          hint={`${integer.format(subscriptions.cancelingAtPeriodEnd)} ativas cancelam ao fim do período`}
        />
      </Group>

      <Group
        title="Financeiro"
        note="Valores estimados a partir dos planos e das reservas pagas online. O valor confirmado no Stripe entra quando a chave de leitura estiver configurada."
      >
        <Card
          title="Receita recorrente (estimada)"
          value={money(overview.mrrInCents)}
          hint="Assinaturas ativas × preço do plano, por mês"
        />
        <Card
          title="Receita em risco"
          value={money(overview.mrrAtRiskInCents)}
          hint="Assinaturas em atraso"
          tone={overview.mrrAtRiskInCents > 0 ? "warning" : "default"}
        />
        <Card
          title={`Pago online (${onlineVolume.windowDays} dias)`}
          value={money(onlineVolume.netInCents)}
          hint={`Sinal ${money(onlineVolume.depositInCents)} · Integral ${money(onlineVolume.fullInCents)} · já sem reembolsos`}
        />
        <Card
          title="Taxa da plataforma (estimada)"
          value={money(onlineVolume.estimatedPlatformFeeInCents)}
          hint={`Sobre o valor pago online nos últimos ${onlineVolume.windowDays} dias`}
        />
      </Group>

      <Group
        title="Repasse pelo aplicativo (Stripe Connect)"
        note="Quantos negócios recebem os pagamentos dos clientes pelo app."
      >
        <Card
          title="Com conta conectada"
          value={integer.format(connect.connected)}
        />
        <Card
          title="Cobrança liberada"
          value={integer.format(connect.chargesEnabled)}
          hint="Já podem receber online"
        />
        <Card
          title="Cadastro pendente"
          value={integer.format(connect.pendingSetup)}
          hint="Conectaram, mas ainda não liberados"
        />
        <Card
          title="Sem conta conectada"
          value={integer.format(connect.notConnected)}
          hint="Recebem só no local"
        />
      </Group>

      <Group title="Crescimento e uso">
        <Card
          title="Negócios cadastrados"
          value={integer.format(overview.totalOrganizations)}
        />
        <Card
          title="Novos em 7 dias"
          value={integer.format(growth.newLast7Days)}
        />
        <Card
          title="Novos em 30 dias"
          value={integer.format(growth.newLast30Days)}
        />
        <Card
          title="Sem nenhuma reserva"
          value={integer.format(usage.organizationsWithoutBookings)}
          hint="Negócios que ainda não usaram"
        />
      </Group>
    </div>
  );
}
