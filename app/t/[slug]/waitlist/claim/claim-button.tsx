"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/ui/button";
import { claimWaitlistSlotGuest } from "@/app/_actions/claim-waitlist-slot-guest";

export function ClaimButton({
  link,
}: {
  link: { waitlistEntryId: string; expiresAt: number; token: string };
}) {
  const t = useTranslations("waitlistClaim");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Chamada direta, não useAction: reservar revalida a página, que passa a
  // mostrar "vaga indisponível" e desmonta este botão antes de um onSuccess
  // rodar. O await segue vivo e leva o cliente à situação real da reserva.
  async function handleClaim() {
    setPending(true);
    setError(null);
    try {
      const result = await claimWaitlistSlotGuest(link);
      if (result?.data) {
        window.location.assign(result.data.statusPath);
        return;
      }
      setError(result?.serverError ?? t("claimError"));
    } catch {
      setError(t("claimError"));
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        className="rounded-full"
        disabled={pending}
        onClick={handleClaim}
      >
        {pending ? t("claiming") : t("claim")}
      </Button>
      {error && (
        <p role="alert" className="text-destructive text-center text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
