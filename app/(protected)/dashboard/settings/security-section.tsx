"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";
import { setPasswordAction } from "@/app/_actions/set-password";
import { Button } from "@/app/_components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/_components/ui/card";
import { PasswordInput } from "@/app/_components/ui/password-input";
import { TwoFactorCard } from "./two-factor-card";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-policy";
import { NewPasswordField } from "@/app/_components/new-password-field";

/**
 * Aba Segurança: definir senha (contas criadas via Google não têm) e 2FA
 * (fluxo em two-factor-card.tsx). Enforcement do 2FA é hoje só um banner (ver
 * dashboard/layout.tsx) — um redirect obrigatório sem esse fluxo já validado
 * em produção arriscaria trancar owners fora do próprio dashboard.
 */
export function SecuritySection({
  twoFactorEnabled,
  hasPassword,
}: {
  twoFactorEnabled: boolean;
  hasPassword: boolean;
}) {
  const t = useTranslations("dashboard.settings");
  const [passwordSet, setPasswordSet] = useState(hasPassword);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const setPasswordActionState = useAction(setPasswordAction, {
    onSuccess: () => {
      setPasswordSet(true);
      setNewPassword("");
      setConfirmPassword("");
      toast.success(t("passwordSet"));
    },
    onError: ({ error }) => toast.error(error.serverError ?? t("passwordSetError")),
  });

  function submitSetPassword(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error(t("passwordMismatch"));
      return;
    }
    setPasswordActionState.execute({ newPassword });
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {!passwordSet && (
        <Card>
          <CardHeader>
            <CardTitle>{t("setPasswordTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">{t("setPasswordHint")}</p>
            <form className="flex flex-col gap-3" onSubmit={submitSetPassword}>
              <NewPasswordField id="set-password-new" label={t("newPassword")} value={newPassword} onValueChange={setNewPassword} />
              <PasswordInput
                label={t("confirmPassword")}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                minLength={PASSWORD_MIN_LENGTH}
                required
              />
              <Button type="submit" disabled={setPasswordActionState.isPending}>
                {setPasswordActionState.isPending ? "..." : t("setPasswordCta")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <TwoFactorCard twoFactorEnabled={twoFactorEnabled} hasPassword={passwordSet} />
    </div>
  );
}
