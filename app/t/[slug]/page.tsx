import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { getOrganizationBySlug, isAccessExpired } from "@/lib/services/organization-service";
import { runWithTenant } from "@/lib/tenant-context";
import { db } from "@/lib/db";
import { getResolvedRules } from "@/lib/services/settings-service";
import { describeRefundPolicy } from "@/lib/rules/policies/refund";
import { requiresOnlinePayment, resolvePaymentMode } from "@/lib/rules/policies/payment-mode";
import { getTenantUrl } from "@/lib/tenant-host";
import { isQuoteBasedCategory } from "@/lib/business-category";
import { ServiceItem } from "./service-item";
import { BackButton } from "./back-button";
import { TenantNav } from "./tenant-nav";
import { StructuredData } from "./structured-data";
import { QuoteRequestForm } from "./quote-request-form";
import { SalonProfile, SalonTeam } from "./salon-profile";
import { TeamAccountNotice } from "./team-account-notice";
import { getMembership } from "@/lib/services/member-service";
import { summarizeOpeningHours, weekdayInTimezone } from "@/lib/booking/opening-hours";
import { toAppLocale } from "@/i18n/locales";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const organization = await getOrganizationBySlug(slug);
  if (!organization || organization.status === "CHURNED") return {};

  const location = await runWithTenant(organization.id, () =>
    db.location.findFirst({ orderBy: { createdAt: "asc" }, select: { description: true, city: true } }),
  );
  const url = getTenantUrl(slug);
  const title = `${organization.name} — Agendamento online`;
  const description =
    location?.description ?? `Agende seu horário em ${organization.name}${location?.city ? ` — ${location.city}` : ""}.`;

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: organization.name,
      locale: organization.defaultLocale,
      images: organization.coverImageUrl ? [{ url: organization.coverImageUrl }] : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: organization.coverImageUrl ? [organization.coverImageUrl] : undefined,
    },
  };
}

/**
 * Página pública do negócio, a que o cliente abre pelo QR code. Acessível
 * apenas via rewrite do proxy ({slug}.bladiq.com), nunca por /t/. Nunca
 * recomenda outro negócio.
 */
const TenantHomePage = async ({
  params,
}: {
  params: Promise<{ slug: string }>;
}) => {
  const { slug } = await params;
  const [organization, t, tPage, session] = await Promise.all([
    getOrganizationBySlug(slug),
    getTranslations("tenant"),
    getTranslations("tenant.page"),
    auth.api.getSession({ headers: await headers() }),
  ]);

  if (!organization || organization.status === "CHURNED") {
    notFound();
  }

  if (organization.status === "SUSPENDED") {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-muted-foreground">{t("suspended")}</p>
      </main>
    );
  }

  if (isAccessExpired(organization)) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="max-w-md text-center text-muted-foreground">{t("trialExpired")}</p>
      </main>
    );
  }

  const [services, staff, defaultLocation, rules] = await runWithTenant(organization.id, () => Promise.all([
    db.service.findMany({ where: { isActive: true }, select: { id: true, name: true, durationMinutes: true, priceInCents: true, currency: true, imageUrl: true, paymentMode: true }, orderBy: { sortOrder: "asc" } }),
    db.staff.findMany({ where: { isActive: true }, select: { id: true, displayName: true, jobTitle: true, services: { select: { serviceId: true } }, workingHours: { select: { weekday: true, startTime: true, endTime: true, validFrom: true, validUntil: true } } }, orderBy: { createdAt: "asc" } }),
    db.location.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true, phone: true, description: true, addressLine1: true, postalCode: true, city: true, countryCode: true } }),
    getResolvedRules(),
  ]));
  const { freeUntilHoursBefore } = describeRefundPolicy(rules);

  const locale = toAppLocale(organization.defaultLocale);
  const staffList = staff.map((member) => ({
    id: member.id,
    displayName: member.displayName,
    serviceIds: member.services.map((link) => link.serviceId),
  }));

  const isTeamMember = session?.user ? Boolean(await getMembership(organization.id, session.user.id)) : false;
  const isQuoteBased = isQuoteBasedCategory(organization.category);
  const week = summarizeOpeningHours(staff.flatMap((member) => member.workingHours));
  const bookClass =
    "fy-focus block rounded-full bg-primary px-6 py-3.5 text-center text-sm font-semibold text-primary-foreground";

  return (
    <main className="relative min-h-screen pb-28 lg:pb-12">
      <StructuredData
        organizationName={organization.name}
        category={organization.category}
        url={getTenantUrl(slug)}
        location={defaultLocation}
        services={services}
        image={organization.coverImageUrl}
      />
      <BackButton href={getTenantUrl("app")} />
      <TenantNav customerName={session?.user?.name ?? null} />
      <header className="relative h-64 sm:h-80">
        {organization.coverImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- vem do Cloudinary, fora dos remotePatterns de next/image
          <img src={organization.coverImageUrl} alt="" className="size-full object-cover" />
        ) : (
          <div aria-hidden="true" className="grid size-full place-items-center bg-primary/10 text-7xl font-bold text-primary">
            {organization.name.charAt(0).toUpperCase()}
          </div>
        )}
      </header>

      {/* Folha arredondada por cima da foto; no desktop, reserva fixa à direita. */}
      <div className="relative mx-auto -mt-7 max-w-5xl rounded-t-[28px] bg-background px-5 pt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-10 lg:px-8 lg:pt-8">
        <div className="flex flex-col gap-8">
          {isTeamMember && (
            <TeamAccountNotice
              slug={slug}
              title={tPage("teamTitle")}
              body={tPage("teamBody")}
              switchLabel={tPage("teamSwitch")}
              switchingLabel={tPage("teamSwitching")}
              errorLabel={tPage("teamError")}
              panelLabel={tPage("teamPanel")}
              dismissLabel={tPage("teamDismiss")}
            />
          )}

          <SalonProfile
            name={organization.name}
            url={getTenantUrl(slug)}
            location={defaultLocation}
            week={week}
            today={weekdayInTimezone(new Date(), organization.timezone)}
            locale={locale}
          />

          <section id="services" className="flex scroll-mt-4 flex-col gap-3">
            <h2 className="text-xl font-bold">{tPage("services")}</h2>
            {isQuoteBased ? (
              <>
                {services.length > 0 && (
                  <p className="text-sm text-muted-foreground">{services.map((service) => service.name).join(" · ")}</p>
                )}
                <QuoteRequestForm locationId={defaultLocation?.id} />
              </>
            ) : (
              <div className="grid gap-3">
                {services.map((service) => (
                  <ServiceItem
                    key={service.id}
                    service={service}
                    eligibleStaff={staffList.filter((member) => member.serviceIds.includes(service.id))}
                    organizationName={organization.name}
                    locale={locale}
                    timezone={organization.timezone}
                    customerName={session?.user?.name ?? null}
                    refundPolicyHours={freeUntilHoursBefore}
                    refundPolicyMode={requiresOnlinePayment(service.paymentMode, rules.paymentMode) ? resolvePaymentMode(service.paymentMode, rules.paymentMode) : null}
                  />
                ))}
              </div>
            )}
          </section>

          <SalonTeam team={staff} />

          {defaultLocation?.description && (
            <section className="flex flex-col gap-2">
              <h2 className="text-xl font-bold">{tPage("about")}</h2>
              <p className="text-[15px] leading-relaxed text-muted-foreground">{defaultLocation.description}</p>
            </section>
          )}

          <a href="/legal/privacy" className="self-start text-[13px] text-muted-foreground underline">
            {tPage("privacy")}
          </a>
        </div>

        {!isQuoteBased && services.length > 0 && (
          <>
            <aside className="sticky top-6 hidden rounded-2xl border bg-card p-5 lg:block">
              <p className="mb-4 text-[17px] font-semibold">{organization.name}</p>
              <a href="#services" className={bookClass}>
                {tPage("bookCta")}
              </a>
            </aside>
            <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 p-3 backdrop-blur lg:hidden">
              <a href="#services" className={bookClass}>
                {tPage("bookCta")}
              </a>
            </div>
          </>
        )}
      </div>
    </main>
  );
};

export default TenantHomePage;
