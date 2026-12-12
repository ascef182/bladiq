"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/app/_components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/app/_components/ui/alert-dialog";
import { createBookingPaymentCheckout } from "@/app/_actions/create-booking-payment-checkout";
import { releaseBookingHold } from "@/app/_actions/release-booking-hold";
import type { PublicBookingState } from "@/lib/booking/public-state";

const POLL_INTERVAL_MS = 5_000;
const MAX_POLLS = 24;

export function BookingStatusActions({
  state,
  access,
}: {
  state: PublicBookingState;
  access: { bookingId: string; expiresAt: number; token: string };
}) {
  const t = useTranslations("bookingStatus");
  const router = useRouter();
  const checkout = useAction(createBookingPaymentCheckout, {
    onSuccess: ({ data }) => {
      if (data?.url) window.location.assign(data.url);
      else toast.error(t("payError"));
    },
    onError: ({ error }) => {
      toast.error(error.serverError ?? t("payError"));
      router.refresh();
    },
  });
  const release = useAction(releaseBookingHold, {
    onSuccess: () => router.refresh(),
    onError: ({ error }) => {
      toast.error(error.serverError ?? t("releaseError"));
      router.refresh();
    },
  });

  // O webhook costuma chegar segundos depois do retorno do Stripe.
  useEffect(() => {
    if (state !== "processing") return;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      if (polls >= MAX_POLLS) clearInterval(timer);
      router.refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [state, router]);

  if (state === "processing" || state === "unverified" || state === "pending") {
    return (
      <Button
        variant="outline"
        className="rounded-full"
        onClick={() => router.refresh()}
      >
        {t("refresh")}
      </Button>
    );
  }
  if (state !== "awaiting_payment") return null;

  const busy = checkout.isPending || release.isPending;
  return (
    <div className="flex flex-col gap-2">
      <Button
        className="rounded-full"
        disabled={busy}
        onClick={() => checkout.execute(access)}
      >
        {checkout.isPending ? t("paying") : t("pay")}
      </Button>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" className="rounded-full" disabled={busy}>
            {release.isPending ? t("releasing") : t("release")}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("releaseTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("releaseBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("releaseBack")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => release.execute(access)}>
              {t("release")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
