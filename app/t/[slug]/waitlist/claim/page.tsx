import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import {
  getOrganizationBySlug,
  isAccessExpired,
} from "@/lib/services/organization-service";
import { getGuestWaitlistOffer } from "@/lib/services/waitlist-offer-service";
import { runWithTenant } from "@/lib/tenant-context";
import { formatDateTimeInTenantTz } from "@/lib/dates";
import { ClaimButton } from "./claim-button";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const querySchema = z.object({
  entry: z.uuid(),
  expires: z.coerce.number().int(),
  token: z.string().min(1).max(128),
});

/**
 * Destino do link "abriu um horário" para quem não tem conta (ver
 * worker/index.ts). Abrir a página só consulta; reservar exige o botão, para
 * um leitor de e-mail que pré-carrega links não consumir a vaga.
 */
export default async function WaitlistClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const [organization, t, locale, query] = await Promise.all([
    getOrganizationBySlug(slug),
    getTranslations("waitlistClaim"),
    getLocale(),
    searchParams,
  ]);
  if (
    !organization ||
    organization.status === "CHURNED" ||
    organization.status === "SUSPENDED"
  ) {
    notFound();
  }

  const parsed = querySchema.safeParse(query);
  const link = parsed.success
    ? {
        waitlistEntryId: parsed.data.entry,
        expiresAt: parsed.data.expires,
        token: parsed.data.token,
      }
    : null;
  const offer =
    link && !isAccessExpired(organization)
      ? await runWithTenant(organization.id, () => getGuestWaitlistOffer(link))
      : null;

  if (!link || !offer) {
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

  const format = (date: Date) =>
    formatDateTimeInTenantTz(date, offer.timezone, locale);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6">
      <div className="text-center">
        <p className="text-muted-foreground text-sm">
          {offer.organizationName}
        </p>
        <h1 className="mt-1 text-xl font-bold">{t("title")}</h1>
      </div>
      <div className="rounded-2xl border p-4 text-center">
        <p className="font-semibold">{offer.serviceName}</p>
        <p className="text-muted-foreground text-sm">{offer.staffName}</p>
        <p className="mt-2 text-lg font-bold">{format(offer.startAt)}</p>
      </div>
      <p className="text-muted-foreground text-center text-sm">
        {t("body", { time: offer.claimUntil ? format(offer.claimUntil) : "" })}
      </p>
      {offer.requiresPayment && (
        <p className="text-muted-foreground text-center text-sm">
          {t("paymentNote")}
        </p>
      )}
      <ClaimButton link={link} />
    </main>
  );
}
