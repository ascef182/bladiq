"use client";

import { useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { getTenantUrl } from "@/lib/tenant-host";

/**
 * Aviso para quem é da EQUIPE do negócio e abriu a página de cliente. Não
 * bloqueia nada: Member (painel) e Customer (cliente) são vínculos
 * independentes da mesma conta. Só deixa claro em qual papel a pessoa está e
 * oferece o caminho para o painel ou para entrar com outra conta.
 */
export function TeamAccountNotice({
  slug,
  title,
  body,
  switchLabel,
  switchingLabel,
  errorLabel,
  panelLabel,
  dismissLabel,
}: {
  slug: string;
  title: string;
  body: string;
  switchLabel: string;
  switchingLabel: string;
  errorLabel: string;
  panelLabel: string;
  dismissLabel: string;
}) {
  const [pending, setPending] = useState(false);
  const storageKey = `bladiq:team-notice:${slug}`;
  const [closedNow, setClosedNow] = useState(false);
  // Dispensado antes (localStorage)? No servidor e na hidratação fica visível.
  const closedBefore = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return window.localStorage.getItem(storageKey) === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );
  const dismissed = closedNow || closedBefore;

  function dismiss() {
    setClosedNow(true);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // modo restrito: some só nesta visita
    }
  }

  async function switchAccount() {
    setPending(true);
    const result = await authClient.signOut();
    if (result.error) {
      toast.error(result.error.message ?? errorLabel);
      setPending(false);
      return;
    }
    window.location.assign(getTenantUrl(slug, "/account/sign-in"));
  }

  if (dismissed) return null;

  return (
    <section
      role="status"
      className="bg-muted/60 relative flex flex-col gap-1.5 rounded-2xl py-3 pr-10 pl-4 text-sm"
    >
      <button
        type="button"
        aria-label={dismissLabel}
        onClick={dismiss}
        className="text-muted-foreground hover:text-foreground absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-full transition-colors"
      >
        <X className="size-4" aria-hidden />
      </button>
      <p className="font-semibold">{title}</p>
      <p className="text-muted-foreground text-[13px] leading-snug">{body}</p>
      <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold">
        <a
          href="/dashboard"
          className="text-primary underline underline-offset-4"
        >
          {panelLabel}
        </a>
        <button
          type="button"
          onClick={switchAccount}
          disabled={pending}
          className="text-muted-foreground hover:text-foreground underline underline-offset-4 disabled:opacity-60"
        >
          {pending ? switchingLabel : switchLabel}
        </button>
      </div>
    </section>
  );
}
