import type { PlatformTrends } from "@/lib/services/platform-admin-service";
import { BarChart, RankBars } from "./charts";

function percentText(value: number | null): string {
  return value === null ? "—" : `${value}%`;
}

function growthText(value: number | null): string {
  if (value === null) return "sem base anterior";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value}% vs. 30 dias antes`;
}

function Kpi({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="bg-card rounded-[20px] p-5 shadow-[var(--fy-shadow)]">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className="mt-1 text-[28px] leading-tight font-semibold tracking-[-0.03em] tabular-nums">
        {value}
      </p>
      <p className="mt-1 text-xs text-[var(--fy-faint)]">{hint}</p>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card rounded-[20px] p-5 shadow-[var(--fy-shadow)]">
      <h3 className="text-base font-semibold tracking-[-0.02em]">{title}</h3>
      <p className="text-muted-foreground mt-0.5 mb-4 text-xs">{subtitle}</p>
      {children}
    </div>
  );
}

export function UsageSection({
  trends,
  activeSubscriptions,
}: {
  trends: PlatformTrends;
  activeSubscriptions: number;
}) {
  const { usage, funnel, topOrganizations } = trends;
  const topMax = Math.max(0, ...topOrganizations.map((entry) => entry.count));

  return (
    <section aria-labelledby="usage-title" className="flex flex-col gap-4">
      <h2 id="usage-title" className="text-lg font-semibold tracking-[-0.02em]">
        Uso do aplicativo e decisões
      </h2>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi
          label="Reservas em 30 dias"
          value={String(usage.bookingsLast30)}
          hint={growthText(usage.bookingsGrowthPercent)}
        />
        <Kpi
          label="Negócios ativos"
          value={String(usage.activeOrganizations30d)}
          hint={`${usage.activeOrganizations7d} nos últimos 7 dias`}
        />
        <Kpi
          label="Cancelamentos"
          value={percentText(usage.cancellationRatePercent)}
          hint={`Faltas: ${percentText(usage.noShowRatePercent)}`}
        />
        <Kpi
          label="Assinaturas ativas"
          value={String(activeSubscriptions)}
          hint="Pagando hoje"
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title="Reservas por dia"
          subtitle="Criadas nos últimos 30 dias, em todos os negócios"
        >
          <BarChart
            title="Reservas por dia"
            points={trends.bookingsPerDay}
            unit="reserva"
            unitPlural="reservas"
            tickEvery={7}
            emptyText="Nenhuma reserva criada neste período."
          />
        </Panel>
        <Panel
          title="Novos negócios por semana"
          subtitle="Cadastros nas últimas 12 semanas"
        >
          <BarChart
            title="Novos negócios por semana"
            points={trends.newOrganizationsPerWeek}
            unit="negócio"
            unitPlural="negócios"
            tickEvery={3}
            emptyText="Nenhum cadastro neste período."
          />
        </Panel>
        <Panel
          title="Da conta criada à assinatura"
          subtitle="Quantos negócios chegaram a cada etapa (cada uma sobre o total de cadastrados)"
        >
          <RankBars
            max={funnel[0]?.count ?? 0}
            emptyText="Nenhum negócio cadastrado ainda."
            items={funnel.map((step) => ({
              label: step.label,
              value: step.count,
              display: `${step.count} · ${step.percentOfTotal}%`,
            }))}
          />
        </Panel>
        <Panel
          title="Negócios que mais usam"
          subtitle="Reservas criadas nos últimos 30 dias"
        >
          <RankBars
            max={topMax}
            emptyText="Ninguém criou reservas neste período."
            items={topOrganizations.map((entry) => ({
              label: entry.name,
              value: entry.count,
              display: String(entry.count),
            }))}
          />
        </Panel>
      </div>
    </section>
  );
}
