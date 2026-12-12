import { headers } from "next/headers";
import Link from "next/link";
import { CalendarDays, ChevronRight, Store, Ticket, User } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { getTenantUrl } from "@/lib/tenant-host";
import {
  listCouponsForUser,
  listOrganizationsWithCustomerForUser,
} from "@/lib/services/customer-app-service";
import { AuthPrompt } from "../auth-prompt";
import { CATEGORY_ICONS } from "../category-pills";
import { EditNameForm, SignOutButton } from "./account-actions";
import { AvatarUploader } from "./avatar-uploader";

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

export default async function CustomerAppAccountPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  const t = await getTranslations("app.account");

  if (!session?.user) {
    return (
      <AuthPrompt
        icon={User}
        title={t("signInPrompt")}
        description={t("signInPromptDescription")}
        ctaLabel={t("signInCta")}
      />
    );
  }

  const [businesses, coupons, locale] = await Promise.all([
    listOrganizationsWithCustomerForUser(session.user.id),
    listCouponsForUser(session.user.id),
    getLocale(),
  ]);
  // This is a server-render timestamp used only to flag expired coupons.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  const menuItems = [
    {
      key: "bookings",
      href: "/bookings",
      icon: CalendarDays,
      label: t("menuBookings"),
      count: 0,
    },
    {
      key: "businesses",
      href: "#negocios",
      icon: Store,
      label: t("menuBusinesses"),
      count: businesses.length,
    },
    {
      key: "coupons",
      href: "#cupons",
      icon: Ticket,
      label: t("menuCoupons"),
      count: coupons.length,
    },
  ];

  return (
    <>
      <header className="px-5 pt-6 pb-1 text-center">
        <h1 className="text-[17px] font-extrabold tracking-tight">
          {t("title")}
        </h1>
      </header>
      <main className="mx-auto flex max-w-2xl flex-col gap-8 p-5">
        <section className="motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 flex flex-col items-center gap-1 text-center motion-safe:duration-500">
          <AvatarUploader
            image={session.user.image ?? null}
            initials={initialsOf(session.user.name)}
            labels={{
              change: t("avatarChange"),
              uploading: t("avatarUploading"),
              success: t("avatarSuccess"),
              invalid: t("avatarInvalid"),
              error: t("avatarError"),
            }}
          />
          <p className="max-w-full truncate text-[22px] font-extrabold tracking-tight">
            {session.user.name}
          </p>
          <p className="text-muted-foreground max-w-full truncate text-sm">
            {session.user.email}
          </p>
        </section>

        <nav
          aria-label={t("title")}
          className="bg-card flex flex-col overflow-hidden rounded-3xl shadow-[0_12px_32px_-18px_rgba(19,26,21,0.18)]"
        >
          {menuItems.map(({ key, href, icon: Icon, label, count }, index) => (
            <Link
              key={key}
              href={href}
              style={{ animationDelay: `${index * 70}ms` }}
              className="hover:bg-muted/60 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:fill-mode-backwards flex min-h-16 items-center gap-3.5 px-4 transition-colors motion-safe:duration-500 [&:not(:last-child)]:border-b"
            >
              <span className="bg-primary/10 text-primary grid size-10 shrink-0 place-items-center rounded-full">
                <Icon className="size-[18px]" strokeWidth={2.2} />
              </span>
              <span className="flex-1 text-[15px] font-semibold">{label}</span>
              {count > 0 ? (
                <span className="bg-primary text-primary-foreground grid min-w-6 place-items-center rounded-full px-1.5 py-0.5 text-xs font-bold">
                  {count}
                </span>
              ) : null}
              <ChevronRight className="text-muted-foreground size-4 shrink-0" />
            </Link>
          ))}
          <SignOutButton />
        </nav>

        <section className="bg-card rounded-3xl p-5 shadow-[0_12px_32px_-18px_rgba(19,26,21,0.18)]">
          <EditNameForm initialName={session.user.name} />
        </section>

        <section id="negocios" className="scroll-mt-4">
          <h2 className="text-muted-foreground mb-3 text-[13px] font-bold tracking-[0.14em] uppercase">
            {t("businessesTitle")}
          </h2>
          {businesses.length === 0 ? (
            <div className="border-border flex flex-col items-center gap-4 rounded-2xl border border-dashed py-12 text-center">
              <p className="text-muted-foreground text-sm">
                {t("businessesEmpty")}
              </p>
              <Link
                href="/"
                className="bg-primary text-primary-foreground rounded-full px-6 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90"
              >
                {t("exploreCta")}
              </Link>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {businesses.map(
                ({ organizationId, organization, hasUnreadMessages }) => {
                  const CategoryIcon =
                    CATEGORY_ICONS[organization.category] ??
                    CATEGORY_ICONS.OTHER;
                  return (
                    <a
                      key={organizationId}
                      href={getTenantUrl(
                        organization.slug,
                        hasUnreadMessages ? "/account/messages" : "/account",
                      )}
                      className="bg-card flex items-center gap-3 rounded-2xl p-3 shadow-sm transition-shadow hover:shadow-md"
                    >
                      <div className="relative shrink-0">
                        {organization.logo ? (
                          // eslint-disable-next-line @next/next/no-img-element -- vem do Cloudinary, fora dos remotePatterns de next/image
                          <img
                            src={organization.logo}
                            alt=""
                            className="size-11 rounded-full object-cover"
                          />
                        ) : (
                          <div className="bg-accent flex size-11 items-center justify-center rounded-full">
                            <CategoryIcon className="text-accent-foreground size-5" />
                          </div>
                        )}
                        {hasUnreadMessages && (
                          <span className="bg-primary ring-card absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2" />
                        )}
                      </div>
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {organization.name}
                      </span>
                      {hasUnreadMessages && (
                        <span className="text-primary shrink-0 text-xs font-medium">
                          {t("newMessage")}
                        </span>
                      )}
                      <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                    </a>
                  );
                },
              )}
            </div>
          )}
        </section>

        <section id="cupons" className="scroll-mt-4">
          <h2 className="text-muted-foreground mb-3 text-[13px] font-bold tracking-[0.14em] uppercase">
            {t("couponsTitle")}
          </h2>
          {coupons.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("couponsEmpty")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {coupons.map(({ id, coupon, organization }) => {
                const expired = Boolean(
                  coupon.validUntil && coupon.validUntil.getTime() < now,
                );
                const inactive = !coupon.isActive || expired;
                const value =
                  coupon.type === "PERCENT"
                    ? t("percentOff", { value: coupon.value })
                    : t("amountOff", {
                        value: new Intl.NumberFormat(locale, {
                          style: "currency",
                          currency: organization.currency,
                        }).format(coupon.value / 100),
                      });
                return (
                  <a
                    key={id}
                    href={getTenantUrl(organization.slug, "/account/coupons")}
                    className={`bg-card flex items-center gap-3 rounded-2xl p-3 shadow-sm transition-shadow hover:shadow-md ${inactive ? "opacity-60" : ""}`}
                  >
                    <div className="bg-accent flex size-11 shrink-0 items-center justify-center rounded-full">
                      <Ticket className="text-accent-foreground size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {organization.name}
                      </p>
                      <p className="text-muted-foreground truncate font-mono text-xs">
                        {coupon.code}
                      </p>
                    </div>
                    <span className="text-primary shrink-0 text-sm font-semibold">
                      {inactive ? t("couponExpired") : value}
                    </span>
                    <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                  </a>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
