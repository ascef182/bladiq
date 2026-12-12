/**
 * Tendências de uso do app para o painel do super admin. Funções puras: recebem
 * linhas já lidas do banco (só datas, status e ids, sem PII) e devolvem números
 * prontos para gráfico. Os dias e semanas seguem o fuso de São Paulo, não o UTC.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIME_ZONE = "America/Sao_Paulo";
const TOP_ORGANIZATIONS = 5;

export type TrendPoint = { key: string; label: string; count: number };

export type BookingUsageRow = {
  organizationId: string;
  createdAt: Date;
  status: string;
};

export type UsageSummary = {
  bookingsLast30: number;
  bookingsPrev30: number;
  /** Variação sobre os 30 dias anteriores; nula quando não há base de comparação. */
  bookingsGrowthPercent: number | null;
  activeOrganizations7d: number;
  activeOrganizations30d: number;
  cancellationRatePercent: number | null;
  noShowRatePercent: number | null;
  topOrganizations: { organizationId: string; count: number }[];
};

export type FunnelInput = {
  hasConnect: boolean;
  hasBooking: boolean;
  isPaying: boolean;
};

export type FunnelStep = {
  label: string;
  count: number;
  percentOfTotal: number;
};

function dayKey(date: Date, timeZone: string): string {
  // "en-CA" formata como AAAA-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function parseKey(key: string): number {
  const [year, month, day] = key.split("-").map(Number);
  return Date.UTC(year!, month! - 1, day!);
}

function formatKey(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

function labelOf(key: string): string {
  const [, month, day] = key.split("-");
  return `${day}/${month}`;
}

function mondayOf(key: string): string {
  const ms = parseKey(key);
  const weekday = new Date(ms).getUTCDay(); // 0 = domingo
  return formatKey(ms - ((weekday + 6) % 7) * DAY_MS);
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

/** Últimos `days` dias (hoje incluído), um ponto por dia, com zero nos dias vazios. */
export function bucketPerDay(
  dates: Date[],
  days: number,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): TrendPoint[] {
  const todayMs = parseKey(dayKey(now, timeZone));
  const points: TrendPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const key = formatKey(todayMs - offset * DAY_MS);
    points.push({ key, label: labelOf(key), count: 0 });
  }
  const byKey = new Map(points.map((point) => [point.key, point]));
  for (const date of dates) {
    const point = byKey.get(dayKey(date, timeZone));
    if (point) point.count += 1;
  }
  return points;
}

/** Últimas `weeks` semanas (segunda a domingo, a atual incluída). */
export function bucketPerWeek(
  dates: Date[],
  weeks: number,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): TrendPoint[] {
  const currentMonday = parseKey(mondayOf(dayKey(now, timeZone)));
  const points: TrendPoint[] = [];
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    const key = formatKey(currentMonday - offset * 7 * DAY_MS);
    points.push({ key, label: labelOf(key), count: 0 });
  }
  const byKey = new Map(points.map((point) => [point.key, point]));
  for (const date of dates) {
    const point = byKey.get(mondayOf(dayKey(date, timeZone)));
    if (point) point.count += 1;
  }
  return points;
}

export function summarizeUsage(
  rows: BookingUsageRow[],
  now: Date,
): UsageSummary {
  const nowMs = now.getTime();
  const last30 = rows.filter(
    (row) => row.createdAt.getTime() > nowMs - 30 * DAY_MS,
  );
  const prev30 = rows.filter((row) => {
    const at = row.createdAt.getTime();
    return at <= nowMs - 30 * DAY_MS && at > nowMs - 60 * DAY_MS;
  });
  const last7 = last30.filter(
    (row) => row.createdAt.getTime() > nowMs - 7 * DAY_MS,
  );

  const perOrganization = new Map<string, number>();
  for (const row of last30) {
    perOrganization.set(
      row.organizationId,
      (perOrganization.get(row.organizationId) ?? 0) + 1,
    );
  }
  const topOrganizations = [...perOrganization.entries()]
    .map(([organizationId, count]) => ({ organizationId, count }))
    .sort(
      (a, b) =>
        b.count - a.count || a.organizationId.localeCompare(b.organizationId),
    )
    .slice(0, TOP_ORGANIZATIONS);

  const rate = (status: string): number | null =>
    last30.length === 0
      ? null
      : percent(
          last30.filter((row) => row.status === status).length,
          last30.length,
        );

  return {
    bookingsLast30: last30.length,
    bookingsPrev30: prev30.length,
    bookingsGrowthPercent:
      prev30.length === 0
        ? null
        : Math.round(((last30.length - prev30.length) / prev30.length) * 100),
    activeOrganizations7d: new Set(last7.map((row) => row.organizationId)).size,
    activeOrganizations30d: perOrganization.size,
    cancellationRatePercent: rate("CANCELLED"),
    noShowRatePercent: rate("NO_SHOW"),
    topOrganizations,
  };
}

/** Etapas de ativação, cada uma contada sobre o total de negócios cadastrados. */
export function buildActivationFunnel(
  organizations: FunnelInput[],
): FunnelStep[] {
  const total = organizations.length;
  const step = (label: string, count: number): FunnelStep => ({
    label,
    count,
    percentOfTotal: percent(count, total),
  });
  return [
    step("Cadastrados", total),
    step(
      "Conectaram o Stripe",
      organizations.filter((o) => o.hasConnect).length,
    ),
    step("Tiveram reserva", organizations.filter((o) => o.hasBooking).length),
    step("Assinam", organizations.filter((o) => o.isPaying).length),
  ];
}
