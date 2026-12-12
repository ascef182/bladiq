"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarClock } from "lucide-react";
import { MAX_RESCHEDULES } from "@/lib/rules/policies/reschedule";
import { cancelMyBooking } from "@/app/_actions/cancel-my-booking";
import { getCancellationPreview } from "@/app/_actions/get-cancellation-preview";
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
import { rescheduleMyBooking } from "@/app/_actions/reschedule-booking";
import { getMyRescheduleAvailability } from "@/app/_actions/get-reschedule-availability";
import { RescheduleSheet } from "@/app/_components/reschedule-sheet";
import type { RescheduleUiState } from "@/lib/booking/reschedule-ui";
import { StatusChip } from "@/app/(protected)/dashboard/agenda/booking-card";

type Item = {
  id: string;
  startAt: string;
  status: string;
  service: string;
  staff: string;
  priceInCents: number;
  currency: string;
  /** Calculado no servidor (checkReschedule); a action revalida de qualquer jeito. */
  reschedule: RescheduleUiState;
  /** Há sinal/pagamento online: o valor segue valendo no novo horário. */
  paid: boolean;
};

const CANCELLABLE_STATUSES = ["PENDING_PAYMENT", "PENDING", "CONFIRMED"];

/** Nada é cancelado com um toque: o diálogo mostra a reserva e o efeito no
 * dinheiro, e só libera a confirmação depois que o servidor responde. */
function CancelButton({
  booking,
  summary,
  locale,
}: {
  booking: Item;
  summary: string;
  locale: string;
}) {
  const t = useTranslations("account.bookings");
  const td = useTranslations("account.bookings.cancelDialog");
  const router = useRouter();
  const preview = useAction(getCancellationPreview);
  const cancel = useAction(cancelMyBooking, {
    onSuccess: () => {
      toast.success(t("cancelled"));
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("cancelError")),
  });
  const terms = preview.isPending ? undefined : preview.result.data;
  const money = (cents: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: booking.currency,
    }).format(cents / 100);

  return (
    <AlertDialog
      onOpenChange={(open) =>
        open && preview.execute({ bookingId: booking.id })
      }
    >
      <AlertDialogTrigger asChild>
        <button
          type="button"
          disabled={cancel.isPending}
          className="text-destructive hover:bg-destructive/10 rounded px-2 py-1 text-xs font-medium"
        >
          {cancel.isPending ? t("cancelling") : t("cancel")}
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{td("title")}</AlertDialogTitle>
          <AlertDialogDescription>{summary}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5 text-sm" aria-live="polite">
          {preview.isPending ? (
            <p className="text-muted-foreground">{td("loading")}</p>
          ) : !terms ? (
            <p className="text-destructive">
              {preview.result.serverError ?? td("loadError")}
            </p>
          ) : !terms.allowed ? (
            <p className="text-destructive">{td("notAllowed")}</p>
          ) : (
            <>
              {terms.refundInCents > 0 && (
                <p>{td("refund", { amount: money(terms.refundInCents) })}</p>
              )}
              {terms.retainedInCents > 0 && (
                <p className="text-destructive">
                  {td("retained", { amount: money(terms.retainedInCents) })}
                </p>
              )}
              {terms.feeInCents > 0 && (
                <p>{td("fee", { amount: money(terms.feeInCents) })}</p>
              )}
              <p className="text-muted-foreground">{td("irreversible")}</p>
            </>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{td("back")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!terms?.allowed}
            onClick={() =>
              cancel.execute({
                bookingId: booking.id,
                expectedRefundInCents: terms?.refundInCents,
              })
            }
          >
            {td("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RescheduleControl({ booking, locale, timezone }: { booking: Item; locale: string; timezone: string }) {
  const t = useTranslations("account.bookings");
  const router = useRouter();
  if (booking.reschedule.kind === "hidden") return null;

  if (booking.reschedule.kind === "disabled") {
    const reasonId = `reschedule-reason-${booking.id}`;
    return (
      <div className="flex flex-col items-end gap-1">
        <button
          type="button"
          aria-disabled="true"
          aria-describedby={reasonId}
          className="cursor-not-allowed rounded px-2 py-1 text-xs font-medium text-muted-foreground opacity-60"
        >
          {t("reschedule")}
        </button>
        <p id={reasonId} className="max-w-56 text-right text-xs text-muted-foreground">
          {t(booking.reschedule.reason === "limit_reached" ? "rescheduleLimitReached" : "rescheduleOutsideWindow", { max: MAX_RESCHEDULES })}
        </p>
      </div>
    );
  }

  return (
    <RescheduleSheet
      triggerLabel={t("reschedule")}
      triggerClassName="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10"
      note={booking.paid ? t("depositStillValid") : undefined}
      loadSlots={async (dateISO) => {
        const result = await getMyRescheduleAvailability({ bookingId: booking.id, dateISO });
        return result?.data ? { slots: result.data } : { error: result?.serverError ?? "" };
      }}
      onConfirm={async (newStartAt) => {
        const result = await rescheduleMyBooking({ bookingId: booking.id, newStartAt });
        if (result?.data) return { ok: true };
        return { ok: false, error: result?.serverError ?? t("rescheduleError") };
      }}
      onDone={(newStartAt) => {
        const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(newStartAt));
        toast.success(t("rescheduled", { date: when }));
        router.refresh();
      }}
    >
      <CalendarClock className="size-3" aria-hidden="true" />
    </RescheduleSheet>
  );
}

export function MyBookings({ bookings, locale, timezone }: { bookings: Item[]; locale: string; timezone: string }) {
  const t = useTranslations("account.bookings");
  if (!bookings.length) {
    return <p className="p-6 text-sm text-muted-foreground">{t("empty")}</p>;
  }
  return (
    <div className="grid gap-3">
      {bookings.map((booking) => {
        const price = new Intl.NumberFormat(locale, { style: "currency", currency: booking.currency }).format(booking.priceInCents / 100);
        const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(booking.startAt));
        return (
          <article key={booking.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-4">
            <div className="min-w-0">
              <p className="font-medium">{booking.service}</p>
              <p className="text-sm text-muted-foreground">{date} · {booking.staff}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              <span className="text-sm font-medium">{price}</span>
              <StatusChip status={booking.status} />
              <RescheduleControl
                booking={booking}
                locale={locale}
                timezone={timezone}
              />
              {CANCELLABLE_STATUSES.includes(booking.status) && (
                <CancelButton
                  booking={booking}
                  summary={`${booking.service} · ${booking.staff} · ${date} · ${price}`}
                  locale={locale}
                />
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
