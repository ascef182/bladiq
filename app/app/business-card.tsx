import { ArrowUpRight, MapPin } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ChooseBusinessLink } from "@/app/(marketing)/find/[city]/choose-business-link";
import { getTenantUrl } from "@/lib/tenant-host";
import type { searchBusinesses } from "@/lib/services/directory-service";
import { CATEGORY_ICONS } from "./category-pills";

type Business = Awaited<ReturnType<typeof searchBusinesses>>[number];

const STAGGER_MS = 60;

/**
 * Cartão da grade do app: foto alta com a categoria em pílula sobre ela e o
 * botão de ação sobreposto, nome e cidade embaixo. Sem nota, coração nem
 * preço: o produto ainda não tem esses dados
 * (docs/product-redesign/07-app-descoberta-spec.md).
 */
export async function BusinessCard({
  business,
  index = 0,
}: {
  business: Business;
  index?: number;
}) {
  const t = await getTranslations("businessCategories");
  const { name, category, slug } = business.organization;
  const image =
    business.organization.coverImageUrl ?? business.organization.logo;
  const Icon = CATEGORY_ICONS[category];

  return (
    <div
      className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500"
      style={{ animationDelay: `${index * STAGGER_MS}ms` }}
    >
      <ChooseBusinessLink
        slug={slug}
        name={name}
        href={getTenantUrl(slug)}
        className="group bg-card relative flex w-full flex-col rounded-[28px] p-2 text-left shadow-[0_10px_30px_-16px_rgba(19,26,21,0.28)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_18px_38px_-16px_rgba(19,26,21,0.38)] active:scale-[0.98]"
      >
        <div className="bg-muted relative aspect-[4/5] overflow-hidden rounded-[22px]">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- vem do Cloudinary, fora dos remotePatterns de next/image
            <img
              src={image}
              alt=""
              className="absolute inset-0 size-full object-cover transition-transform duration-700 group-hover:scale-105"
            />
          ) : (
            <div className="from-primary absolute inset-0 flex items-center justify-center bg-gradient-to-br to-[var(--fy-800)]">
              <span
                aria-hidden
                className="text-6xl font-extrabold tracking-tight text-white/30"
              >
                {name.charAt(0).toUpperCase()}
              </span>
            </div>
          )}
          <div
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/45 to-transparent"
          />
          <span className="absolute top-2.5 left-2.5 inline-flex max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-full bg-white/85 py-1 pr-2.5 pl-2 text-[11px] font-bold text-[#131a15] shadow-sm backdrop-blur-md">
            <Icon className="text-primary size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{t(category)}</span>
          </span>
          <span
            aria-hidden
            className="bg-primary absolute right-2.5 bottom-2.5 grid size-10 place-items-center rounded-full text-white shadow-lg ring-4 ring-white/90 transition-transform duration-300 group-hover:scale-110 group-hover:rotate-12"
          >
            <ArrowUpRight className="size-[18px]" strokeWidth={2.6} />
          </span>
        </div>
        <div className="px-2 pt-3 pb-1.5">
          <p className="truncate text-[15px] leading-tight font-extrabold tracking-tight">
            {name}
          </p>
          <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
            <MapPin className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{business.city}</span>
          </p>
        </div>
      </ChooseBusinessLink>
    </div>
  );
}
