import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { resolveSafeReturnUrl } from "@/lib/auth/safe-return";
import { getTenantUrl } from "@/lib/tenant-host";
import { BackButton } from "@/app/t/[slug]/back-button";
import { AppSignInForm } from "./app-sign-in-form";

/** Destino absoluto e seguro: relativo vira endereço do app; qualquer endereço de fora é ignorado. */
function resolveReturnTo(raw: string | undefined): string {
  const fallback = getTenantUrl("app", "/account");
  const safe = resolveSafeReturnUrl(raw, fallback);
  return safe.startsWith("/") ? getTenantUrl("app", safe) : safe;
}

export default async function CustomerAppSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { returnTo: rawReturnTo } = await searchParams;
  const returnTo = resolveReturnTo(Array.isArray(rawReturnTo) ? rawReturnTo[0] : rawReturnTo);

  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user) redirect(returnTo);

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <BackButton />
      <span className="text-lg font-bold tracking-tight">Bladiq</span>
      <AppSignInForm returnTo={returnTo} />
    </main>
  );
}
