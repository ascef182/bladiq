"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Sparkles } from "lucide-react";
import { PasswordInput } from "@/app/_components/ui/password-input";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPassword,
  generateStrongPassword,
  scorePassword,
} from "@/lib/auth/password-policy";

const STRENGTH_STYLE = ["bg-destructive", "bg-destructive", "bg-amber-500", "bg-primary", "bg-primary"] as const;

/**
 * Campo para ESCOLHER uma senha (cadastro, convite, redefinição). Orienta antes
 * do envio e sugere uma senha forte; quem protege de verdade é o servidor
 * (lib/auth/password-policy-plugin.ts). Para entrar com uma senha que já existe
 * use PasswordInput direto, com autoComplete="current-password".
 */
export function NewPasswordField({
  id,
  label,
  value,
  onValueChange,
  email,
}: {
  id: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  email?: string;
}) {
  const t = useTranslations("passwordField");
  const [suggested, setSuggested] = useState(false);
  const check = checkPassword(value, { email });
  const score = scorePassword(value);

  function suggest() {
    onValueChange(generateStrongPassword());
    setSuggested(true);
  }

  const problem = (() => {
    if (value.length === 0 || check.ok) return null;
    if (check.reason === "tooShort") return t("tooShort", { count: PASSWORD_MIN_LENGTH - value.length });
    return t(check.reason);
  })();

  return (
    <div className="grid gap-2">
      <PasswordInput
        id={id}
        label={label}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          setSuggested(false);
        }}
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        // Safari/iCloud Chaves usa esta dica para sugerir uma senha que passa na regra.
        {...{ passwordrules: `minlength: ${PASSWORD_MIN_LENGTH}; maxlength: ${PASSWORD_MAX_LENGTH}; required: lower; required: upper; required: digit;` }}
        aria-describedby={`${id}-help`}
        required
        showPasswordLabel={t("show")}
        hidePasswordLabel={t("hide")}
        {...(suggested ? { type: "text" } : {})}
      />
      <div id={`${id}-help`} className="grid gap-1.5" aria-live="polite">
        {value.length > 0 && (
          <div className="flex items-center gap-2">
            <div className="flex h-1.5 flex-1 gap-1" aria-hidden="true">
              {[1, 2, 3, 4].map((step) => (
                <span key={step} className={`flex-1 rounded-full ${score >= step ? STRENGTH_STYLE[score] : "bg-muted"}`} />
              ))}
            </div>
            <span className="text-xs font-medium">{t(`strength${score}`)}</span>
          </div>
        )}
        <p className={`text-xs ${problem ? "text-destructive" : "text-muted-foreground"}`}>
          {problem ?? t("hint", { min: PASSWORD_MIN_LENGTH })}
        </p>
        {suggested && <p className="text-xs text-muted-foreground">{t("suggestedNote")}</p>}
        <button
          type="button"
          onClick={suggest}
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          <Sparkles className="size-3.5" aria-hidden="true" />
          {t("suggest")}
        </button>
      </div>
    </div>
  );
}
