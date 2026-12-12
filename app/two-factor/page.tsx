import { getTranslations } from "next-intl/server";
import { AuthSplitLayout } from "@/app/_components/auth-split-layout";
import { safeNextUrl } from "@/lib/safe-next-url";
import { getRootDomain } from "@/lib/tenant-host";
import { VerifyStep } from "./verify-step";

/** Para onde o login com Google vai quando a conta tem 2FA ativo. */
export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const [{ next }, t] = await Promise.all([searchParams, getTranslations("signIn")]);
  return (
    <AuthSplitLayout quote={t("quote")} quoteAuthor={t("quoteAuthor")}>
      <VerifyStep next={safeNextUrl(next, getRootDomain())} />
    </AuthSplitLayout>
  );
}
