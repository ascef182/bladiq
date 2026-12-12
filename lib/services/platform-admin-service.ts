import { db } from "@/lib/db";
import { prisma } from "@/lib/prisma";
import { logAuditEvent } from "@/lib/services/audit-service";
import { runWithPlatformScope } from "@/lib/tenant-context";
import {
  estimatePlatformFee,
  summarizeOrganizations,
  type PlatformSummary,
} from "@/lib/services/platform-metrics";
import {
  bucketPerDay,
  bucketPerWeek,
  buildActivationFunnel,
  summarizeUsage,
} from "@/lib/services/platform-trends";

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 10;
const TREND_DAYS = 30;
const TREND_WEEKS = 12;
// Teto de segurança: o painel nunca carrega mais que isso de uma vez.
const MAX_TREND_BOOKINGS = 50_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type Page<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

/** Página pedida → página válida (1..pageCount). Entrada ruim vira a primeira. */
function resolvePage(requested: number, pageSize: number, total: number) {
  const size = Math.min(
    Math.max(1, Math.trunc(pageSize) || DEFAULT_PAGE_SIZE),
    MAX_PAGE_SIZE,
  );
  const pageCount = Math.max(1, Math.ceil(total / size));
  const wanted = Number.isFinite(requested) ? Math.trunc(requested) : 1;
  const page = Math.min(Math.max(1, wanted), pageCount);
  return { size, pageCount, page, skip: (page - 1) * size };
}

// Leituras cross-tenant do /superadmin (read-only, dono da plataforma).
// Organization NÃO é tenant-scoped (é o próprio limite do tenant) — client
// cru, como em organization-service.ts. AuditLog ESTÁ em TENANT_MODELS —
// leitura cross-tenant só via runWithPlatformScope + db (bypass explícito).

/**
 * Membro e reserva são tabelas de tenant (RLS): contar pela relação do
 * Prisma, sem contexto de tenant, devolve zero. Por isso as contagens saem de
 * `groupBy` sob escopo de plataforma explícito e são coladas na organização.
 */
export async function listOrganizationSummaries() {
  const organizations = await prisma.organization.findMany({
    orderBy: { createdAt: "desc" },
  });
  return withUsageCounts(organizations);
}

/** Uma página de negócios (mais novos primeiro), com contagens reais só dos que aparecem nela. */
export async function listOrganizationPage(params: {
  page: number;
  pageSize?: number;
  /** Restringe a estes negócios (usado em testes para isolar dados). */
  organizationIds?: string[];
}): Promise<Page<PlatformOrganizationSummary>> {
  const where = params.organizationIds
    ? { id: { in: params.organizationIds } }
    : {};
  const total = await prisma.organization.count({ where });
  const { size, pageCount, page, skip } = resolvePage(
    params.page,
    params.pageSize ?? DEFAULT_PAGE_SIZE,
    total,
  );
  const organizations = await prisma.organization.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip,
    take: size,
  });
  return {
    items: await withUsageCounts(organizations),
    total,
    page,
    pageSize: size,
    pageCount,
  };
}

async function withUsageCounts<T extends { id: string }>(organizations: T[]) {
  const organizationIds = organizations.map((organization) => organization.id);
  const [memberCounts, bookingCounts] = await Promise.all([
    runWithPlatformScope(() =>
      db.member.groupBy({
        by: ["organizationId"],
        where: { organizationId: { in: organizationIds } },
        _count: { _all: true },
      }),
    ),
    runWithPlatformScope(() =>
      db.booking.groupBy({
        by: ["organizationId"],
        where: { organizationId: { in: organizationIds } },
        _count: { _all: true },
      }),
    ),
  ]);
  const members = new Map(
    memberCounts.map((row) => [row.organizationId, row._count._all]),
  );
  const bookings = new Map(
    bookingCounts.map((row) => [row.organizationId, row._count._all]),
  );

  return organizations.map((organization) => ({
    ...organization,
    _count: {
      members: members.get(organization.id) ?? 0,
      bookings: bookings.get(organization.id) ?? 0,
    },
  }));
}

export type PlatformOrganizationSummary = Awaited<
  ReturnType<typeof listOrganizationSummaries>
>[number];

export type PlatformAuditEvent = {
  id: string;
  createdAt: Date;
  action: string;
  entity: string;
  entityId: string | null;
  organizationId: string | null;
  organizationName: string | null;
  metadata: unknown;
};

export async function listRecentAuditEvents(
  limit = 50,
): Promise<PlatformAuditEvent[]> {
  const events = await runWithPlatformScope(() =>
    db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: limit }),
  );
  return decorateAuditEvents(events);
}

/** Uma página da trilha de auditoria (mais novos primeiro). */
export async function listAuditEventPage(params: {
  page: number;
  pageSize?: number;
  /** Restringe aos eventos destes negócios (usado em testes para isolar dados). */
  organizationIds?: string[];
}): Promise<Page<PlatformAuditEvent>> {
  const where = params.organizationIds
    ? { organizationId: { in: params.organizationIds } }
    : {};
  const total = await runWithPlatformScope(() => db.auditLog.count({ where }));
  const { size, pageCount, page, skip } = resolvePage(
    params.page,
    params.pageSize ?? DEFAULT_PAGE_SIZE,
    total,
  );
  const events = await runWithPlatformScope(() =>
    db.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: size,
    }),
  );
  return {
    items: await decorateAuditEvents(events),
    total,
    page,
    pageSize: size,
    pageCount,
  };
}

type RawAuditEvent = Awaited<ReturnType<typeof db.auditLog.findMany>>[number];

async function decorateAuditEvents(
  events: RawAuditEvent[],
): Promise<PlatformAuditEvent[]> {
  const organizationIds = [
    ...new Set(
      events.map((e) => e.organizationId).filter((id): id is string => !!id),
    ),
  ];
  const organizations = await prisma.organization.findMany({
    where: { id: { in: organizationIds } },
    select: { id: true, name: true },
  });
  const nameById = new Map(organizations.map((o) => [o.id, o.name]));

  return events.map((event) => ({
    id: event.id,
    createdAt: event.createdAt,
    action: event.action,
    entity: event.entity,
    entityId: event.entityId,
    organizationId: event.organizationId,
    organizationName: event.organizationId
      ? (nameById.get(event.organizationId) ?? null)
      : null,
    metadata: event.metadata,
  }));
}

const ONLINE_VOLUME_WINDOW_DAYS = 30;

export type PlatformOverview = PlatformSummary & {
  /** Pago online nos últimos 30 dias, já descontados os reembolsos. */
  onlineVolume: {
    windowDays: number;
    netInCents: number;
    depositInCents: number;
    fullInCents: number;
    estimatedPlatformFeeInCents: number;
  };
};

/**
 * Visão geral da plataforma: só números agregados (sem pessoa, sem e-mail,
 * sem id do Stripe). `organizationIds` restringe o cálculo (usado em testes e
 * em filtros futuros); sem ele, considera todos os negócios.
 */
export async function getPlatformOverview(
  options: { now?: Date; organizationIds?: readonly string[] } = {},
): Promise<PlatformOverview> {
  const now = options.now ?? new Date();
  const since = new Date(
    now.getTime() - ONLINE_VOLUME_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  );
  const orgFilter = options.organizationIds
    ? { id: { in: [...options.organizationIds] } }
    : {};

  // Reserva é tabela de tenant (RLS): contar pela relação, sem contexto,
  // devolve zero. A contagem precisa do escopo de plataforma explícito.
  const bookingCounts = await runWithPlatformScope(() =>
    db.booking.groupBy({
      by: ["organizationId"],
      where: options.organizationIds
        ? { organizationId: { in: [...options.organizationIds] } }
        : {},
      _count: { _all: true },
    }),
  );
  const bookingsByOrganization = new Map(
    bookingCounts.map((group) => [group.organizationId, group._count._all]),
  );

  const organizations = await prisma.organization.findMany({
    where: orgFilter,
    select: {
      id: true,
      subscriptionStatus: true,
      subscriptionPlan: true,
      cancelAtPeriodEnd: true,
      trialEndsAt: true,
      createdAt: true,
      stripeConnectAccountId: true,
      chargesEnabled: true,
    },
  });
  const summary = summarizeOrganizations(
    organizations.map(({ id, ...org }) => ({
      ...org,
      bookingsCount: bookingsByOrganization.get(id) ?? 0,
    })),
    now,
  );

  const volumeByMode = await runWithPlatformScope(() =>
    db.booking.groupBy({
      by: ["paymentMode"],
      where: {
        paymentStatus: { in: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] },
        paidAt: { gte: since, lte: now },
        ...(options.organizationIds
          ? { organizationId: { in: [...options.organizationIds] } }
          : {}),
      },
      _sum: { paymentReceivedInCents: true, refundedAmountInCents: true },
    }),
  );

  let depositInCents = 0;
  let fullInCents = 0;
  for (const group of volumeByMode) {
    const net =
      (group._sum.paymentReceivedInCents ?? 0) -
      (group._sum.refundedAmountInCents ?? 0);
    if (group.paymentMode === "DEPOSIT") depositInCents += net;
    else if (group.paymentMode === "FULL_PREPAYMENT") fullInCents += net;
  }
  const netInCents = depositInCents + fullInCents;

  return {
    ...summary,
    onlineVolume: {
      windowDays: ONLINE_VOLUME_WINDOW_DAYS,
      netInCents,
      depositInCents,
      fullInCents,
      estimatedPlatformFeeInCents: estimatePlatformFee(netInCents),
    },
  };
}

/**
 * Tendências de uso para decidir: reservas por dia, negócios novos por semana,
 * resumo de uso, ranking e funil de ativação. Só números, datas e nomes de
 * negócio: nunca e-mail, nome de cliente nem id do Stripe.
 */
export async function getPlatformTrends(
  params: { now?: Date; organizationIds?: string[] } = {},
) {
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - 2 * TREND_DAYS * DAY_MS);
  const scope = params.organizationIds
    ? { organizationId: { in: params.organizationIds } }
    : {};

  const [recentBookings, bookingTotals, organizations] = await Promise.all([
    runWithPlatformScope(() =>
      db.booking.findMany({
        where: { ...scope, createdAt: { gt: since } },
        select: { organizationId: true, createdAt: true, status: true },
        orderBy: { createdAt: "desc" },
        take: MAX_TREND_BOOKINGS,
      }),
    ),
    runWithPlatformScope(() =>
      db.booking.groupBy({
        by: ["organizationId"],
        where: scope,
        _count: { _all: true },
      }),
    ),
    prisma.organization.findMany({
      where: params.organizationIds
        ? { id: { in: params.organizationIds } }
        : {},
      select: {
        id: true,
        name: true,
        createdAt: true,
        subscriptionStatus: true,
        stripeConnectAccountId: true,
      },
    }),
  ]);

  const usage = summarizeUsage(recentBookings, now);
  const nameById = new Map(organizations.map((o) => [o.id, o.name]));
  const withBookings = new Set(bookingTotals.map((row) => row.organizationId));
  const windowStart = now.getTime() - TREND_DAYS * DAY_MS;

  return {
    bookingsPerDay: bucketPerDay(
      recentBookings
        .filter((row) => row.createdAt.getTime() > windowStart)
        .map((row) => row.createdAt),
      TREND_DAYS,
      now,
    ),
    newOrganizationsPerWeek: bucketPerWeek(
      organizations.map((o) => o.createdAt),
      TREND_WEEKS,
      now,
    ),
    usage,
    topOrganizations: usage.topOrganizations.map((entry) => ({
      organizationId: entry.organizationId,
      name: nameById.get(entry.organizationId) ?? "Negócio removido",
      count: entry.count,
    })),
    funnel: buildActivationFunnel(
      organizations.map((o) => ({
        hasConnect: o.stripeConnectAccountId !== null,
        hasBooking: withBookings.has(o.id),
        isPaying: o.subscriptionStatus === "ACTIVE",
      })),
    ),
  };
}

export type PlatformTrends = Awaited<ReturnType<typeof getPlatformTrends>>;

/** Trilha de auditoria: quem abriu o financeiro da plataforma (sem negócio associado). */
export async function recordPlatformFinanceView(
  actorId: string,
): Promise<void> {
  await runWithPlatformScope(() =>
    logAuditEvent({
      entity: "PlatformDashboard",
      action: "PLATFORM_FINANCE_VIEWED",
      actorId,
    }),
  );
}
