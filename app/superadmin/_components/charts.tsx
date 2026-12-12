import type { TrendPoint } from "@/lib/services/platform-trends";

// Gráficos do painel do super admin: SVG gerado no servidor, sem biblioteca.
// Uma série, uma cor (verde da marca), barras finas com o topo arredondado,
// grade discreta, dica ao passar o mouse (<title>) e tabela para leitor de tela.

const WIDTH = 640;
const HEIGHT = 200;
const MARGIN = { top: 12, right: 8, bottom: 26, left: 34 };
const MAX_BAR_WIDTH = 14;
const BAR_RADIUS = 4;

function niceMax(value: number): number {
  if (value <= 4) return Math.max(1, value);
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10]
    .map((m) => m * magnitude)
    .find((candidate) => candidate >= value);
  return step ?? value;
}

function roundedTopBar(
  x: number,
  base: number,
  width: number,
  height: number,
): string {
  const radius = Math.min(BAR_RADIUS, height, width / 2);
  const top = base - height;
  return `M${x},${base}V${top + radius}a${radius},${radius} 0 0 1 ${radius},${-radius}H${x + width - radius}a${radius},${radius} 0 0 1 ${radius},${radius}V${base}Z`;
}

export function BarChart({
  title,
  points,
  unit,
  unitPlural,
  tickEvery,
  emptyText,
}: {
  title: string;
  points: TrendPoint[];
  unit: string;
  unitPlural: string;
  /** A cada quantos pontos mostrar o rótulo do eixo (o último sempre aparece). */
  tickEvery: number;
  emptyText: string;
}) {
  const total = points.reduce((sum, point) => sum + point.count, 0);
  const max = niceMax(Math.max(0, ...points.map((point) => point.count)));
  const plotWidth = WIDTH - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const base = MARGIN.top + plotHeight;
  const band = plotWidth / points.length;
  const barWidth = Math.min(MAX_BAR_WIDTH, band * 0.55);
  const ticks = max >= 4 ? [0, max / 2, max] : [0, max];
  const noun = (count: number) => (count === 1 ? unit : unitPlural);

  return (
    <figure>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${title}: ${total} ${noun(total)} no período`}
        className="h-auto w-full text-[var(--fy-700)]"
      >
        {ticks.map((tick) => {
          const y = base - (tick / max) * plotHeight;
          return (
            <g key={tick}>
              <line
                x1={MARGIN.left}
                x2={WIDTH - MARGIN.right}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={tick === 0 ? 0.35 : 0.12}
              />
              <text
                x={MARGIN.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize={11}
                fill="var(--fy-faint)"
              >
                {Number.isInteger(tick) ? tick : tick.toFixed(1)}
              </text>
            </g>
          );
        })}
        {points.map((point, index) => {
          const slotX = MARGIN.left + index * band;
          const barX = slotX + (band - barWidth) / 2;
          const height = (point.count / max) * plotHeight;
          const showTick = (points.length - 1 - index) % tickEvery === 0;
          return (
            <g key={point.key} className="group">
              <title>{`${point.label}: ${point.count} ${noun(point.count)}`}</title>
              <rect
                x={slotX}
                y={MARGIN.top}
                width={band}
                height={plotHeight}
                fill="transparent"
              />
              {point.count > 0 ? (
                <path
                  d={roundedTopBar(barX, base, barWidth, height)}
                  fill="currentColor"
                  className="transition-opacity group-hover:opacity-70"
                />
              ) : null}
              {showTick ? (
                <text
                  x={slotX + band / 2}
                  y={HEIGHT - 8}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--fy-faint)"
                >
                  {point.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {total === 0 ? (
        <p className="mt-1 text-xs text-[var(--fy-faint)]">{emptyText}</p>
      ) : null}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Período</th>
            <th scope="col">{unitPlural}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.key}>
              <th scope="row">{point.label}</th>
              <td>{point.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export type RankItem = { label: string; value: number; display: string };

/** Barras horizontais (ranking e funil): rótulo, barra proporcional e valor em texto. */
export function RankBars({
  items,
  max,
  emptyText,
}: {
  items: RankItem[];
  max: number;
  emptyText: string;
}) {
  if (items.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-[var(--fy-faint)]">
        {emptyText}
      </p>
    );
  }
  const scale = max > 0 ? max : 1;
  return (
    <ul className="flex flex-col gap-4">
      {items.map((item) => (
        <li key={item.label}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{item.label}</span>
            <span className="text-muted-foreground flex-none tabular-nums">
              {item.display}
            </span>
          </div>
          <div className="bg-muted mt-1.5 h-2 rounded-full" aria-hidden="true">
            <div
              className="h-full rounded-full bg-[var(--fy-700)]"
              style={{
                width: `${Math.min(100, Math.max(item.value > 0 ? 2 : 0, (item.value / scale) * 100))}%`,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
