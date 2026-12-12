import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Scissors, Sparkles, Hand, HeartPulse, Store } from "lucide-react";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  { value: "BARBERSHOP", Icon: Scissors },
  { value: "HAIR_SALON", Icon: Sparkles },
  { value: "NAIL_SALON", Icon: Hand },
  { value: "BEAUTY_SALON", Icon: HeartPulse },
  { value: "OTHER", Icon: Store },
] as const;

export const CATEGORY_VALUES = CATEGORIES.map((c) => c.value);

export const CATEGORY_ICONS: Record<
  string,
  (typeof CATEGORIES)[number]["Icon"]
> = Object.fromEntries(CATEGORIES.map(({ value, Icon }) => [value, Icon]));

function buildHref(q: string | undefined, category?: string) {
  const params = new URLSearchParams();
  if (q?.trim()) params.set("q", q);
  if (category) params.set("category", category);
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export async function CategoryPills({
  active,
  q,
}: {
  active?: string;
  q?: string;
}) {
  const t = await getTranslations("businessCategories");
  const tApp = await getTranslations("app");

  const base =
    "shrink-0 rounded-full px-5 py-3 text-sm font-bold transition-all active:scale-95";
  const on = "bg-primary text-primary-foreground shadow-sm";
  const off = "bg-card text-muted-foreground shadow-sm hover:text-foreground";

  return (
    <div className="-mx-5 flex snap-x gap-2.5 overflow-x-auto px-5 pb-1 [&::-webkit-scrollbar]:hidden">
      <Link href={buildHref(q)} className={cn(base, !active ? on : off)}>
        {tApp("categoriesAll")}
      </Link>
      {CATEGORIES.map(({ value }) => (
        <Link
          key={value}
          href={buildHref(q, value)}
          className={cn(base, active === value ? on : off)}
        >
          {t(value)}
        </Link>
      ))}
    </div>
  );
}
