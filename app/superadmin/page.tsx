import { getTenantUrl } from "@/lib/tenant-host";
import { PLAN_DISPLAY_NAMES } from "@/lib/billing/plan-limits";
import {
  getPlatformOverview,
  getPlatformTrends,
  listAuditEventPage,
  listOrganizationPage,
  recordPlatformFinanceView,
} from "@/lib/services/platform-admin-service";
import { Badge } from "@/app/_components/ui/badge";
import { requireSuperadmin } from "./_lib/require-superadmin";
import { OverviewCards } from "./overview-cards";
import { Pagination } from "./_components/pagination";
import { UsageSection } from "./_components/usage-section";

const PAGE_SIZE = 10;

type SearchParams = Promise<{
  negocios?: string;
  eventos?: string;
}>;

function pageNumber(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

// Ações que representam falha/atenção no feed — destacadas em vermelho.
const FAILURE_ACTIONS = new Set(["ONBOARDING_FAILED"]);

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

const SUBSCRIPTION_LABELS: Record<string, string> = {
  ACTIVE: "Ativa",
  TRIALING: "Em teste",
  PAST_DUE: "Em atraso",
  CANCELED: "Cancelada",
};

function planLabel(plan: string | null): string {
  if (!plan) return "—";
  return PLAN_DISPLAY_NAMES[plan as keyof typeof PLAN_DISPLAY_NAMES] ?? plan;
}

function subscriptionBadgeVariant(
  status: string,
): "default" | "secondary" | "destructive" {
  if (status === "ACTIVE" || status === "TRIALING") return "default";
  if (status === "PAST_DUE" || status === "CANCELED") return "destructive";
  return "secondary";
}

export default async function SuperadminOverviewPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const session = await requireSuperadmin();

  // O layout já mostra o aviso de 2FA, mas o layout não é fronteira de dado:
  // a página também recusa sozinha, sem buscar nada, quando o 2FA não está ativo.
  if (!session.user.twoFactorEnabled) return null;

  const [organizationPage, eventPage, overview, trends] = await Promise.all([
    listOrganizationPage({
      page: pageNumber(query.negocios),
      pageSize: PAGE_SIZE,
    }),
    listAuditEventPage({
      page: pageNumber(query.eventos),
      pageSize: PAGE_SIZE,
    }),
    getPlatformOverview(),
    getPlatformTrends(),
  ]);
  const organizations = organizationPage.items;
  const events = eventPage.items;
  const currentParams = {
    negocios:
      organizationPage.page > 1 ? String(organizationPage.page) : undefined,
    eventos: eventPage.page > 1 ? String(eventPage.page) : undefined,
  };
  await recordPlatformFinanceView(session.user.id);

  return (
    <div className="flex flex-col gap-10">
      <div>
        <p className="text-sm font-medium text-[var(--fy-text)]">Plataforma</p>
        <h1 className="text-[34px] leading-tight font-semibold tracking-[-0.03em]">
          Visão geral
        </h1>
      </div>

      <OverviewCards overview={overview} />

      <UsageSection
        trends={trends}
        activeSubscriptions={overview.subscriptions.active}
      />

      <section id="negocios" aria-labelledby="orgs-title">
        <h2
          id="orgs-title"
          className="text-lg font-semibold tracking-[-0.02em]"
        >
          Negócios ({organizationPage.total})
        </h2>
        <div className="bg-card mt-4 overflow-x-auto rounded-[20px] shadow-[var(--fy-shadow)]">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-xs font-medium tracking-[0.04em] text-[var(--fy-faint)] uppercase">
                <th className="px-5 py-4">Negócio</th>
                <th className="px-3 py-4">Plano</th>
                <th className="px-3 py-4">Assinatura</th>
                <th className="px-3 py-4">Teste até</th>
                <th className="px-3 py-4">Criado em</th>
                <th className="px-3 py-4 text-right">Membros</th>
                <th className="px-5 py-4 text-right">Reservas</th>
              </tr>
            </thead>
            <tbody>
              {organizations.map((org) => (
                <tr key={org.id} className="border-border/60 border-t">
                  <td className="px-5 py-3.5">
                    <span className="block font-medium">{org.name}</span>
                    <a
                      href={getTenantUrl(org.slug)}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-xs text-[var(--fy-faint)] underline-offset-2 hover:underline"
                    >
                      {org.slug}
                    </a>
                  </td>
                  <td className="px-3 py-3.5">
                    {planLabel(org.subscriptionPlan)}
                  </td>
                  <td className="px-3 py-3.5">
                    <Badge
                      variant={subscriptionBadgeVariant(org.subscriptionStatus)}
                    >
                      {SUBSCRIPTION_LABELS[org.subscriptionStatus] ??
                        org.subscriptionStatus}
                    </Badge>
                  </td>
                  <td className="px-3 py-3.5">
                    {org.trialEndsAt ? dateFormat.format(org.trialEndsAt) : "—"}
                  </td>
                  <td className="px-3 py-3.5">
                    {dateFormat.format(org.createdAt)}
                  </td>
                  <td className="px-3 py-3.5 text-right tabular-nums">
                    {org._count.members}
                  </td>
                  <td className="px-5 py-3.5 text-right tabular-nums">
                    {org._count.bookings}
                  </td>
                </tr>
              ))}
              {organizations.length === 0 && (
                <tr>
                  <td
                    className="text-muted-foreground px-5 py-8 text-center"
                    colSpan={7}
                  >
                    Nenhum negócio ainda.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          param="negocios"
          page={organizationPage.page}
          pageCount={organizationPage.pageCount}
          total={organizationPage.total}
          current={currentParams}
          anchor="negocios"
          noun="negócios"
        />
      </section>

      <section id="eventos" aria-labelledby="events-title">
        <h2
          id="events-title"
          className="text-lg font-semibold tracking-[-0.02em]"
        >
          Eventos recentes
        </h2>
        <ul className="bg-card mt-4 flex flex-col rounded-[20px] p-2 text-xs shadow-[var(--fy-shadow)]">
          {events.map((event) => (
            <li
              key={event.id}
              className="hover:bg-muted/60 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2.5"
            >
              <span className="text-muted-foreground">
                {dateFormat.format(event.createdAt)}
              </span>
              <span
                className={
                  FAILURE_ACTIONS.has(event.action)
                    ? "text-destructive font-semibold"
                    : "font-semibold"
                }
              >
                {event.action}
              </span>
              <span className="text-muted-foreground">
                {event.entity}
                {event.entityId ? ` (${event.entityId})` : ""}
              </span>
              {event.organizationName && (
                <Badge variant="secondary">{event.organizationName}</Badge>
              )}
            </li>
          ))}
          {events.length === 0 && (
            <li className="text-muted-foreground px-3 py-8 text-center">
              Nenhum evento ainda.
            </li>
          )}
        </ul>
        <Pagination
          param="eventos"
          page={eventPage.page}
          pageCount={eventPage.pageCount}
          total={eventPage.total}
          current={currentParams}
          anchor="eventos"
          noun="eventos"
        />
      </section>
    </div>
  );
}
