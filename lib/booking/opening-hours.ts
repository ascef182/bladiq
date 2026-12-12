type WorkingHour = {
  weekday: number; // 0 (domingo) – 6 (sábado)
  startTime: string; // "09:00"
  endTime: string;
  validFrom: Date | null;
  validUntil: Date | null;
};

export type DayHours = { weekday: number; hours: { start: string; end: string } | null };

/**
 * Horário de funcionamento mostrado na página pública, derivado da agenda da
 * equipe: do primeiro que entra ao último que sai. Não promete vaga.
 */
export function summarizeOpeningHours(entries: WorkingHour[], now: Date = new Date()): DayHours[] {
  const current = entries.filter(
    (entry) => (!entry.validFrom || entry.validFrom <= now) && (!entry.validUntil || entry.validUntil >= now),
  );
  return Array.from({ length: 7 }, (_, weekday) => {
    const day = current.filter((entry) => entry.weekday === weekday);
    if (day.length === 0) return { weekday, hours: null };
    // "HH:mm" com zero à esquerda ordena corretamente como texto.
    const start = day.map((entry) => entry.startTime).sort()[0]!;
    const end = day.map((entry) => entry.endTime).sort().at(-1)!;
    return { weekday, hours: { start, end } };
  });
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function weekdayInTimezone(date: Date, timezone: string): number {
  return WEEKDAYS.indexOf(new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: timezone }).format(date));
}
