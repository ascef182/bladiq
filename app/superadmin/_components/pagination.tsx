import Link from "next/link";

type PaginationProps = {
  /** Nome do parâmetro de busca desta lista (ex.: "negocios"). */
  param: string;
  page: number;
  pageCount: number;
  total: number;
  /** Parâmetros de busca atuais, para preservar a página das outras listas. */
  current: Record<string, string | undefined>;
  /** Âncora para voltar à mesma seção após o clique. */
  anchor: string;
  noun: string;
};

function hrefFor(
  param: string,
  target: number,
  current: Record<string, string | undefined>,
  anchor: string,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    if (key !== param && value) query.set(key, value);
  }
  if (target > 1) query.set(param, String(target));
  const text = query.toString();
  return `/superadmin${text ? `?${text}` : ""}#${anchor}`;
}

const BUTTON =
  "inline-flex h-9 items-center rounded-full px-4 text-sm font-medium transition-colors";

export function Pagination({
  param,
  page,
  pageCount,
  total,
  current,
  anchor,
  noun,
}: PaginationProps) {
  if (pageCount <= 1) {
    return (
      <p className="text-muted-foreground px-1 pt-3 text-xs">
        {total} {noun}
      </p>
    );
  }
  return (
    <nav
      aria-label={`Paginação de ${noun}`}
      className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3"
    >
      <p className="text-muted-foreground text-xs">
        Página {page} de {pageCount} · {total} {noun}
      </p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link
            href={hrefFor(param, page - 1, current, anchor)}
            scroll={false}
            className={`${BUTTON} bg-card hover:bg-muted shadow-[var(--fy-shadow)]`}
          >
            Anterior
          </Link>
        ) : (
          <span
            className={`${BUTTON} text-[var(--fy-faint)]`}
            aria-disabled="true"
          >
            Anterior
          </span>
        )}
        {page < pageCount ? (
          <Link
            href={hrefFor(param, page + 1, current, anchor)}
            scroll={false}
            className={`${BUTTON} bg-card hover:bg-muted shadow-[var(--fy-shadow)]`}
          >
            Próxima
          </Link>
        ) : (
          <span
            className={`${BUTTON} text-[var(--fy-faint)]`}
            aria-disabled="true"
          >
            Próxima
          </span>
        )}
      </div>
    </nav>
  );
}
