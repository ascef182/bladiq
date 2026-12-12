"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, CalendarDays, User } from "lucide-react";

const TABS = [
  { href: "/", labelKey: "home", icon: Home },
  { href: "/bookings", labelKey: "bookings", icon: CalendarDays },
  { href: "/account", labelKey: "account", icon: User },
] as const;

/**
 * Barra de abas fixa do app de descoberta (app.{root}, wrapper TWA) — padrão
 * de app mobile, não o Sheet/hamburger do dashboard (MobileNav), que é
 * desktop-first. "/" é ativo só em match exato pra não acender junto com
 * "/bookings"/"/account".
 */
export function BottomNav({
  labels,
}: {
  labels: Record<(typeof TABS)[number]["labelKey"], string>;
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Principal"
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-5 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex w-full max-w-xs items-center justify-between rounded-full bg-[#131a15] p-1.5 shadow-[0_18px_40px_-12px_rgba(19,26,21,0.55)]">
        {TABS.map(({ href, labelKey, icon: Icon }) => {
          const active =
            href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-label={labels[labelKey]}
              aria-current={active ? "page" : undefined}
              className={`flex h-11 items-center justify-center gap-2 rounded-full text-[13px] font-bold transition-all duration-300 ${
                active
                  ? "bg-primary px-5 text-white"
                  : "w-11 text-white/60 hover:text-white"
              }`}
            >
              <Icon className="size-[18px]" strokeWidth={2.2} />
              {active ? labels[labelKey] : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
