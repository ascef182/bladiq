import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { auth } from "@/lib/auth";
import { getRootUrl, getTenantUrl } from "@/lib/tenant-host";
import {
  listFeaturedBusinesses,
  searchBusinesses,
} from "@/lib/services/directory-service";
import { AppSearchBar } from "./search-bar";
import { CategoryPills, CATEGORY_VALUES } from "./category-pills";
import { BusinessCard } from "./business-card";
import { HomeHeader } from "./home-header";
import { PromoCarousel, type PromoSlide } from "./promo-carousel";
import { AppIntroduction } from "./app-introduction";

/**
 * Entrada do app de cliente final (wrapper TWA/WKWebView aponta pra cá) —
 * sem sessão, cliente não "loga" numa barbearia. Server Component de
 * verdade agora (não só um redirect stub): busca/categoria via searchParams
 * viram uma query real (searchBusinesses); sem filtro, mostra recomendados.
 * LastVisitedCard (client, localStorage) é só um atalho opcional pro
 * último negócio escolhido — nunca redireciona sozinho.
 */
const MAX_QUERY_LENGTH = 80;

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function CustomerAppHomePage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[];
    category?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const q = firstValue(params.q)?.slice(0, MAX_QUERY_LENGTH);
  const rawCategory = firstValue(params.category);
  const category = CATEGORY_VALUES.find((value) => value === rawCategory);
  const hasFilter = Boolean(q?.trim()) || Boolean(category);

  const [t, tCategories, businesses, session] = await Promise.all([
    getTranslations("app"),
    getTranslations("businessCategories"),
    hasFilter
      ? searchBusinesses({ query: q, category })
      : listFeaturedBusinesses(60),
    auth.api.getSession({ headers: await headers() }),
  ]);

  const firstName = session?.user?.name?.trim() || null;
  const categoryOptions = CATEGORY_VALUES.map((value) => ({
    value,
    label: tCategories(value),
  }));
  const slides = buildSlides({
    businesses,
    labels: {
      book: {
        eyebrow: t("promoBookEyebrow"),
        title: t("promoBookTitle"),
        cta: t("promoBookCta"),
      },
      fast: {
        eyebrow: t("promoFastEyebrow"),
        title: t("promoFastTitle"),
        cta: t("promoFastCta"),
      },
      owner: {
        eyebrow: t("promoOwnerEyebrow"),
        title: t("promoOwnerTitle"),
        cta: t("promoOwnerCta"),
      },
    },
  });

  return (
    <main className="bg-background min-h-screen">
      <AppIntroduction
        authenticated={Boolean(session?.user)}
        hasFilter={hasFilter}
      />
      <HomeHeader
        name={firstName}
        image={session?.user?.image ?? null}
        authenticated={Boolean(session?.user)}
        labels={{
          morning: t("greetingMorning"),
          afternoon: t("greetingAfternoon"),
          evening: t("greetingEvening"),
          neutral: t("greetingNeutral"),
          welcomeBack: t("welcomeBack"),
          guestName: t("guestName"),
          signIn: t("signInShort"),
          notifications: t("notifications"),
          notificationsEmpty: t("notificationsEmpty"),
        }}
      />

      <div className="flex flex-col gap-6 px-5 pt-5 pb-4">
        <AppSearchBar
          labels={{
            placeholder: t("searchPlaceholder"),
            filters: t("filters"),
            filtersCategory: t("categoryTitle"),
            filtersApply: t("filtersApply"),
            filtersClear: t("filtersClear"),
            categoriesAll: t("categoriesAll"),
          }}
          initialQuery={q}
          activeCategory={category}
          categories={categoryOptions}
        />

        {!hasFilter ? (
          <PromoCarousel
            slides={slides}
            label={t("featuredLabel")}
            dotLabel={t.raw("promoDot") as string}
          />
        ) : null}

        <section
          aria-labelledby="home-categories"
          className="flex flex-col gap-3.5"
        >
          <h2
            id="home-categories"
            className="text-lg font-extrabold tracking-tight"
          >
            {t("categoryTitle")}
          </h2>
          <CategoryPills active={category} q={q} />
        </section>

        <section
          aria-labelledby="home-list"
          id="recomendados"
          className="scroll-mt-4"
        >
          <div className="mb-3.5 flex items-baseline justify-between">
            <h2
              id="home-list"
              className="text-lg font-extrabold tracking-tight"
            >
              {category
                ? tCategories(category)
                : hasFilter
                  ? t("resultsTitle")
                  : t("featuredTitle")}
            </h2>
            {hasFilter ? (
              <Link
                href="/"
                className="text-primary text-[13px] font-bold hover:underline"
              >
                {t("seeAll")}
              </Link>
            ) : null}
          </div>
          {businesses.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("empty")}</p>
          ) : (
            <div className="grid grid-cols-2 gap-3.5">
              {businesses.map((business, index) => (
                <BusinessCard
                  key={business.id}
                  business={business}
                  index={index}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

type Business = Awaited<ReturnType<typeof listFeaturedBusinesses>>[number];

/**
 * Os slides usam só o que existe: texto de marca da Bladiq e as fotos dos
 * negócios já listados. Sem desconto nem cupom inventado; cupom real entra
 * aqui quando houver consulta pública dele.
 */
function buildSlides({
  businesses,
  labels,
}: {
  businesses: Business[];
  labels: Record<
    "book" | "fast" | "owner",
    { eyebrow: string; title: string; cta: string }
  >;
}): PromoSlide[] {
  const photoOf = (business?: Business) =>
    business?.organization.coverImageUrl ?? business?.organization.logo ?? null;
  const first = businesses[0];
  const second = businesses[1] ?? first;
  return [
    {
      id: "book",
      ...labels.book,
      href: first ? getTenantUrl(first.organization.slug) : "#recomendados",
      imageUrl: photoOf(first),
    },
    {
      id: "fast",
      ...labels.fast,
      href: "#recomendados",
      imageUrl: photoOf(second),
    },
    {
      id: "owner",
      ...labels.owner,
      href: getRootUrl("/"),
      imageUrl: null,
    },
  ];
}
