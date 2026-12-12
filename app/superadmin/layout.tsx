import Link from "next/link";
import {
  LayoutDashboard,
  ListChecks,
  ShieldAlert,
  UserPlus,
} from "lucide-react";
import { SecuritySection } from "@/app/(protected)/dashboard/settings/security-section";
import { DashboardSidebar } from "@/app/(protected)/dashboard/dashboard-sidebar";
import { MobileNav } from "@/app/(protected)/dashboard/mobile-nav";
import { ThemeToggle } from "@/app/(protected)/dashboard/theme-toggle";
import { UserMenu } from "@/app/(protected)/dashboard/user-menu";
import type {
  NavGroupLabels,
  NavItem,
} from "@/app/(protected)/dashboard/sidebar-nav";
import { Badge } from "@/app/_components/ui/badge";
import { Logo } from "@/app/_components/ui/logo";
import { hasCredentialAccount } from "@/lib/services/account-service";
import { requireSuperadmin } from "./_lib/require-superadmin";

// Área interna do dono da plataforma — single-locale (pt), sem next-intl,
// seguindo o precedente de app/superadmin/queues/page.tsx.
export default async function SuperadminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireSuperadmin();

  // MFA obrigatório sem grace period (diferente de owner em
  // dashboard/layout.tsx): superadmin é o maior privilégio da plataforma
  // (acesso cross-tenant, impersonation, audit log de todos os tenants) —
  // sem a fricção de onboarding de massa que justifica o prazo de 7 dias
  // pra owner, então não há razão pra tolerar a mesma janela de exposição
  // aqui. Bloqueia a UI em vez de redirect: reaproveita o SecuritySection
  // já usado por owners (mesmo fluxo testado), sem risco de redirect loop.
  if (!session.user.twoFactorEnabled) {
    const hasPassword = await hasCredentialAccount(session.user.id);
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 p-6 pt-16 text-center">
        <ShieldAlert className="size-8 text-amber-600" />
        <h1 className="text-lg font-semibold">
          Autenticação em duas etapas obrigatória
        </h1>
        <p className="text-muted-foreground text-sm">
          Contas superadmin exigem 2FA ativado antes de acessar a área
          administrativa da plataforma.
        </p>
        <SecuritySection twoFactorEnabled={false} hasPassword={hasPassword} />
        <Link href="/superadmin" className="text-sm underline">
          Já ativei — continuar
        </Link>
      </div>
    );
  }

  const navItems: NavItem[] = [
    {
      href: "/superadmin",
      label: "Visão geral",
      icon: <LayoutDashboard strokeWidth={1.7} />,
      group: "menu",
    },
    {
      href: "/superadmin/queues",
      label: "Filas",
      icon: <ListChecks strokeWidth={1.7} />,
      group: "menu",
    },
    {
      href: "/superadmin/referrals",
      label: "Indicações",
      icon: <UserPlus strokeWidth={1.7} />,
      group: "menu",
    },
  ];
  const groupLabels: NavGroupLabels = { menu: "Plataforma", general: "" };

  return (
    <div
      data-testid="superadmin-shell"
      className="flex min-h-[100dvh] w-full gap-[14px] p-2.5 sm:p-[14px] lg:h-[100dvh] lg:min-h-0 lg:overflow-hidden"
    >
      <DashboardSidebar
        organizationName="Bladiq"
        items={navItems}
        groupLabels={groupLabels}
        navLabel="Navegação da plataforma"
        homeHref="/superadmin"
        footer={
          <p className="bg-card text-muted-foreground rounded-[20px] p-4 text-xs leading-5 shadow-[var(--fy-shadow)]">
            Área restrita. Toda abertura do painel financeiro fica registrada na
            auditoria.
          </p>
        }
      />

      <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:gap-[14px] lg:min-h-0">
        <header className="bg-muted relative z-30 flex items-center gap-2 rounded-[22px] p-2.5 sm:gap-3 sm:rounded-[26px] sm:px-4 sm:py-3">
          <Link
            href="/superadmin"
            className="fy-focus grid size-11 flex-none place-items-center rounded-full lg:hidden"
          >
            <Logo className="size-9 text-[var(--fy-mark)]" />
            <span className="sr-only">Bladiq</span>
          </Link>
          <Badge variant="secondary">Superadmin</Badge>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
            <ThemeToggle label="Alternar tema" />
            <UserMenu
              name={session.user.name}
              email={session.user.email}
              roleLabel="Superadmin"
              signOutLabel="Sair"
              signingOutLabel="Saindo…"
              signOutErrorFallback="Não foi possível sair. Tente de novo."
            />
          </div>
        </header>

        <main className="fy-scroll bg-muted min-w-0 flex-1 rounded-[22px] px-2.5 pt-6 pb-28 sm:rounded-[26px] sm:px-[22px] lg:min-h-0 lg:overflow-y-auto lg:pb-10">
          {children}
        </main>
      </div>

      <MobileNav
        items={navItems}
        groupLabels={groupLabels}
        navLabel="Navegação da plataforma"
        moreLabel="Mais"
        closeLabel="Fechar"
      />
    </div>
  );
}
