import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { getOrganizationBySlug } from "@/lib/services/organization-service";
import { getBookingStatusView } from "@/lib/services/booking-status-service";
import { runWithTenant } from "@/lib/tenant-context";
import { formatDateTimeInTenantTz } from "@/lib/dates";
import type { PublicBookingState } from "@/lib/booking/public-state";
import { ConfirmationMark } from "@/app/_components/confirmation-mark";
import { BookingStatusActions } from "./status-actions";

// O token está na URL: não indexar nem repassar no Referer.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const querySchema = z.object({
  booking: z.uuid(),
  expires: z.coerce.number().int(),
  token: z.string().min(1).max(128),
});

const TEXT_KEYS = {
  paid: ["paidTitle", "paidBody"],
  confirmed: ["confirmedTitle", "confirmedBody"],
  pending: ["pendingTitle", "pendingBody"],
  processing: ["processingTitle", "processingBody"],
  awaiting_payment: ["awaitingTitle", "awaitingBody"],
  unverified: ["unverifiedTitle", "unverifiedBody"],
  inactive: ["inactiveTitle", "inactiveBody"],
} as const satisfies Record<PublicBookingState, readonly [string, string]>;

/**
 * Situação real de uma reserva, lida do banco a cada acesso. É para onde o
 * Stripe devolve o cliente (pagando ou não): a URL não afirma resultado.
 */
export default async function BookingStatusPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const [organization, t, locale, query] = await Promise.all([
    getOrganizationBySlug(slug),
    getTranslations("bookingStatus"),
    getLocale(),
    searchParams,
  ]);
  if (!organization) notFound();

  const parsed = querySchema.safeParse(query);
  const access = parsed.success
    ? {
        bookingId: parsed.data.booking,
        expiresAt: parsed.data.expires,
        token: parsed.data.token,
      }
    : null;
  const view = access
    ? await runWithTenant(organization.id, () => getBookingStatusView(access))
    : null;

  if (!access || !view) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-bold">{t("invalidTitle")}</h1>
        <p className="text-muted-foreground text-sm">{t("invalidBody")}</p>
        <Link href="/" className="text-primary text-sm font-medium underline">
          {t("backToSite")}
        </Link>
      </main>
    );
  }

  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: view.currency,
  });
  const [titleKey, bodyKey] = TEXT_KEYS[view.state];
  const holdUntil = view.holdExpiresAt
    ? formatDateTimeInTenantTz(view.holdExpiresAt, view.timezone, locale)
    : "";
  const rows = [
    [t("service"), view.serviceName],
    [t("staff"), view.staffName],
    [t("when"), formatDateTimeInTenantTz(view.startAt, view.timezone, locale)],
    [t("price"), money.format(view.priceInCents / 100)],
    ...(view.state === "awaiting_payment"
      ? [[t("payNow"), money.format(view.onlinePaymentAmountInCents / 100)]]
      : []),
  ];

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6">
      <div className="flex flex-col items-center text-center" role="status">
        {view.state === "paid" || view.state === "confirmed" ? (
          <ConfirmationMark className="mb-4" />
        ) : null}
        <p className="text-muted-foreground text-sm">{view.organizationName}</p>
        <h1 className="mt-1 text-xl font-bold">{t(titleKey)}</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          {t(bodyKey, { time: holdUntil })}
        </p>
      </div>
      <dl className="bg-card flex flex-col gap-2.5 rounded-3xl p-5 text-sm shadow-[0_12px_32px_-18px_rgba(19,26,21,0.18)]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <BookingStatusActions state={view.state} access={access} />
      <Link
        href="/"
        className="text-primary text-center text-sm font-medium underline"
      >
        {t("backToSite")}
      </Link>
    </main>
  );
}
