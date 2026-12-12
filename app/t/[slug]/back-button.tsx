"use client";

import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/ui/button";

const POSITION = "absolute top-4 left-4 z-10 rounded-full";

/**
 * Sem `href`: router.back(), porque algumas telas são abertas de lugares
 * diferentes e o histórico sabe de onde a pessoa veio.
 * Com `href`: link fixo. Na página do negócio ele aponta para o app de
 * descoberta, pois quem chega direto pelo QR code não tem histórico e o
 * botão não faria nada.
 */
export function BackButton({ href }: { href?: string }) {
  const router = useRouter();
  const t = useTranslations("common");

  if (href) {
    return (
      <Button asChild size="icon" variant="secondary" className={POSITION}>
        {/* <a>, não <Link>: o app é outro subdomínio. */}
        <a href={href} aria-label={t("back")}>
          <ChevronLeft className="size-5" />
        </a>
      </Button>
    );
  }

  return (
    <Button size="icon" variant="secondary" className={POSITION} aria-label={t("back")} onClick={() => router.back()}>
      <ChevronLeft className="size-5" />
    </Button>
  );
}
