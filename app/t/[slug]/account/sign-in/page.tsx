import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { resolveSafeReturnUrl } from "@/lib/auth/safe-return";
import { getTenantUrl } from "@/lib/tenant-host";
import { getOrganizationBySlug } from "@/lib/services/organization-service";

/**
 * A página do negócio não tem login nem cadastro próprios: a entrada de
 * cliente vive no app (app.{raiz}). Aqui só encaminhamos para lá, com o
 * endereço de volta (validado). Mantém a rota para links e e-mails antigos.
 */
export default async function AccountSignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { slug } = await params;
  const { returnTo: rawReturnTo } = await searchParams;
  const organization = await getOrganizationBySlug(slug);
  if (!organization) redirect("/");

  const fallback = getTenantUrl(slug, "/account");
  const raw = Array.isArray(rawReturnTo) ? rawReturnTo[0] : rawReturnTo;
  const safe = resolveSafeReturnUrl(raw, fallback);
  const returnTo = safe.startsWith("/") ? getTenantUrl(slug, safe) : safe;

  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user) redirect(returnTo);

  redirect(getTenantUrl("app", `/account/sign-in?returnTo=${encodeURIComponent(returnTo)}`));
}
