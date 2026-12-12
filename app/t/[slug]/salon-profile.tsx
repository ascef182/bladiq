import { ChevronDown, Clock, MapPin, Navigation, Phone } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { DayHours } from "@/lib/booking/opening-hours";
import { ShareButton } from "./share-button";

const actionClass =
  "fy-focus flex flex-col items-center gap-1.5 rounded-2xl border bg-card px-2 py-3 text-xs font-semibold transition-colors hover:bg-muted";

type Location = { addressLine1: string; city: string; phone: string | null } | null;

/** Nome, endereço, atalhos e horário: o topo da página do negócio. */
export async function SalonProfile({
  name,
  url,
  location,
  week,
  today,
  locale,
}: {
  name: string;
  url: string;
  location: Location;
  week: DayHours[];
  today: number;
  locale: string;
}) {
  const t = await getTranslations("tenant.page");
  const address = location ? `${location.addressLine1} · ${location.city}` : null;
  const phone = location?.phone?.replace(/[^\d+]/g, "");
  const todayHours = week[today]?.hours;
  const hasHours = week.some((day) => day.hours);
  // 2023-01-01 foi um domingo: serve de base para o nome de cada dia.
  const dayName = (weekday: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2023, 0, 1 + weekday));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-[28px] font-bold leading-9 tracking-[-0.02em]">{name}</h1>
        {address && (
          <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
            <MapPin className="mt-0.5 size-4 flex-none" aria-hidden="true" />
            {address}
          </p>
        )}
      </div>

      <div className="grid grid-cols-3 gap-3">
        {phone && (
          <a href={`tel:${phone}`} className={actionClass}>
            <Phone className="size-5 text-primary" aria-hidden="true" />
            {t("call")}
          </a>
        )}
        {address && (
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location!.addressLine1}, ${location!.city}`)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={actionClass}
          >
            <Navigation className="size-5 text-primary" aria-hidden="true" />
            {t("directions")}
          </a>
        )}
        <ShareButton url={url} title={name} label={t("share")} copiedLabel={t("linkCopied")} className={actionClass} />
      </div>

      {hasHours && (
        <details className="group rounded-2xl border bg-card px-4 py-3">
          <summary className="fy-focus flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
            <Clock className="size-4 text-primary" aria-hidden="true" />
            {todayHours ? t("today", todayHours) : t("closedToday")}
            <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <ul className="mt-3 grid gap-1.5 text-sm text-muted-foreground">
            {week.map((day) => (
              <li key={day.weekday} className="flex justify-between gap-3">
                <span className="capitalize">{dayName(day.weekday)}</span>
                <span>{day.hours ? `${day.hours.start}–${day.hours.end}` : t("closed")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Quem atende. Só iniciais: foto de profissional depende de autorização. */
export async function SalonTeam({ team }: { team: { id: string; displayName: string; jobTitle: string | null }[] }) {
  const t = await getTranslations("tenant.page");
  if (team.length === 0) return null;
  const initials = (name: string) =>
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("");

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-bold">{t("team")}</h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {team.map((member) => (
          <li key={member.id} className="flex flex-col items-center gap-2 rounded-2xl border bg-card p-4 text-center">
            <span
              aria-hidden="true"
              className="grid size-16 place-items-center rounded-full bg-primary/10 text-lg font-bold text-primary"
            >
              {initials(member.displayName)}
            </span>
            <span className="text-sm font-semibold">{member.displayName}</span>
            {member.jobTitle && <span className="text-xs text-muted-foreground">{member.jobTitle}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
