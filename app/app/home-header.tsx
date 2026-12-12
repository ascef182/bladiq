"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Bell, User } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/app/_components/ui/popover";

type Period = "morning" | "afternoon" | "evening";

function periodOf(hour: number): Period {
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

const noopSubscribe = () => () => {};

/**
 * Período do dia lido do relógio do aparelho (o servidor não sabe o fuso de
 * quem abre). No servidor e na hidratação devolve null, e o texto neutro
 * entra no lugar; o cliente troca pela saudação certa sem erro de hidratação.
 */
function useDayPeriod(): Period | null {
  return useSyncExternalStore(
    noopSubscribe,
    () => periodOf(new Date().getHours()),
    () => null,
  );
}

function initialsOf(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

export interface HomeHeaderLabels {
  morning: string;
  afternoon: string;
  evening: string;
  neutral: string;
  welcomeBack: string;
  guestName: string;
  signIn: string;
  notifications: string;
  notificationsEmpty: string;
}

/**
 * Topo da home do app: avatar (foto do Google ou iniciais), saudação pela
 * hora, nome e o sino. Sem sessão, o avatar vira o atalho de entrada.
 */
export function HomeHeader({
  name,
  image,
  authenticated,
  labels,
}: {
  name: string | null;
  image: string | null;
  authenticated: boolean;
  labels: HomeHeaderLabels;
}) {
  const period = useDayPeriod();
  const greeting = period ? labels[period] : labels.neutral;
  const firstName = name?.trim().split(/\s+/)[0] ?? null;

  return (
    <header className="flex items-center justify-between gap-3 px-5 pt-6">
      <Link
        href={authenticated ? "/account" : "/account/sign-in"}
        className="group flex min-w-0 items-center gap-3"
      >
        <span className="bg-card ring-card relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full shadow-sm ring-2 transition-transform group-active:scale-95">
          {authenticated && image ? (
            // eslint-disable-next-line @next/next/no-img-element -- foto do Google ou do Cloudinary, fora dos remotePatterns de next/image
            <img
              src={image}
              alt=""
              referrerPolicy="no-referrer"
              className="size-full object-cover"
            />
          ) : authenticated && firstName ? (
            <span className="from-primary grid size-full place-items-center bg-gradient-to-br to-[var(--fy-800)] text-[15px] font-extrabold text-white">
              {initialsOf(firstName)}
            </span>
          ) : (
            <User className="text-muted-foreground size-5" aria-hidden />
          )}
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-muted-foreground text-xs font-medium">
            {authenticated ? greeting : labels.guestName}
          </span>
          <span className="truncate text-[17px] font-extrabold tracking-tight">
            {authenticated ? (firstName ?? labels.welcomeBack) : labels.signIn}
          </span>
        </span>
      </Link>

      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={labels.notifications}
            className="bg-card grid size-12 shrink-0 place-items-center rounded-full shadow-sm transition-transform active:scale-95"
          >
            <Bell className="size-5" strokeWidth={2.1} aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 rounded-2xl p-4 text-sm">
          <p className="font-bold">{labels.notifications}</p>
          <p className="text-muted-foreground mt-1">
            {labels.notificationsEmpty}
          </p>
        </PopoverContent>
      </Popover>
    </header>
  );
}
