import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getTenantUrl } from "@/lib/tenant-host";
import { BottomNav } from "./bottom-nav";

/** Link do cliente final (app.): título e prévia próprios, para não se
 *  confundir com o site que vende o Bladiq aos donos. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  const title = t("metaTitle");
  const description = t("metaDescription");
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: getTenantUrl("app"),
      siteName: "Bladiq",
    },
  };
}

export default async function CustomerAppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = await getTranslations("app.nav");

  return (
    <div className="text-foreground min-h-screen bg-[#dcdfdc]">
      {/* Coluna de celular: no computador o app fica centralizado, como no aparelho. */}
      <div className="bg-background relative mx-auto min-h-screen max-w-[480px] pb-28 md:shadow-[0_0_80px_-30px_rgba(19,26,21,0.35)]">
        {children}
      </div>
      <BottomNav
        labels={{
          home: t("home"),
          bookings: t("bookings"),
          account: t("account"),
        }}
      />
    </div>
  );
}
