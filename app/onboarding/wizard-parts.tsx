"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { motion, MotionConfig } from "motion/react";
import { Button } from "@/app/_components/ui/button";
import { Label } from "@/app/_components/ui/label";

export const WIZARD_TOTAL_STEPS = 3;

/** Mola com leve exagero: entra rápido, passa um pouco do ponto e assenta. */
export const SPRING = { type: "spring", stiffness: 380, damping: 24 } as const;
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/** Entrada por baixo, com atraso opcional para escalonar blocos em cascata. */
export function Rise({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease: EASE_OUT, delay }}
    >
      {children}
    </motion.div>
  );
}

/** Moldura do cadastro: coluna do formulário com progresso e, no desktop, o painel de benefícios ao lado. */
export function WizardShell({
  step,
  stepName,
  children,
}: {
  step: number;
  stepName: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("onboarding");
  const headingRef = useRef<HTMLDivElement>(null);

  // Ao trocar de passo, leva o foco ao topo do conteúdo (leitor de tela e teclado).
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const benefits = t.raw("asideBenefits") as string[];

  return (
    <MotionConfig reducedMotion="user">
      <main className="bg-background grid min-h-screen lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col items-center px-5 pt-6 lg:px-8 lg:pt-10">
          <div className="flex w-full max-w-[640px] flex-1 flex-col">
            <p className="mb-6 text-lg font-extrabold tracking-tight lg:mb-8">
              Bladiq
            </p>
            <div
              role="progressbar"
              aria-label={t("progressLabel")}
              aria-valuemin={1}
              aria-valuemax={WIZARD_TOTAL_STEPS}
              aria-valuenow={step}
              className="mb-2.5 flex gap-2"
            >
              {Array.from({ length: WIZARD_TOTAL_STEPS }, (_, index) => (
                <span
                  key={index}
                  className="bg-foreground/15 relative h-[5px] flex-1 overflow-hidden rounded-full"
                >
                  <motion.span
                    className="bg-primary absolute inset-0 origin-left rounded-full"
                    initial={false}
                    animate={{ scaleX: index < step ? 1 : 0 }}
                    transition={{
                      ...SPRING,
                      delay: index < step ? index * 0.08 : 0,
                    }}
                  />
                </span>
              ))}
            </div>
            <div
              ref={headingRef}
              tabIndex={-1}
              className="text-muted-foreground mb-6 text-[13px] font-semibold outline-none"
            >
              {t("stepCounter", { current: step, total: WIZARD_TOTAL_STEPS })} ·{" "}
              {stepName}
            </div>
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_OUT }}
            >
              {children}
            </motion.div>
          </div>
        </div>

        <aside className="hidden flex-col justify-between bg-[var(--fy-800)] p-10 text-white lg:flex">
          <div>
            <h2 className="mb-5 text-[22px] font-extrabold tracking-tight">
              {t("asideTitle")}
            </h2>
            <ul className="flex flex-col gap-3.5">
              {benefits.map((benefit) => (
                <li
                  key={benefit}
                  className="flex items-start gap-3 text-[14.5px] leading-snug text-white/90"
                >
                  <Check
                    className="mt-0.5 size-4 shrink-0 text-emerald-300"
                    aria-hidden
                  />
                  {benefit}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-[13px] text-white/70">{t("asideFooter")}</p>
        </aside>
      </main>
    </MotionConfig>
  );
}

export function WizardHeading({
  title,
  lead,
}: {
  title: string;
  lead: string;
}) {
  return (
    <>
      <h1 className="mb-2 text-[26px] leading-tight font-extrabold tracking-tight lg:text-[29px]">
        {title}
      </h1>
      <p className="text-muted-foreground mb-6 text-[15px] leading-relaxed">
        {lead}
      </p>
    </>
  );
}

export function WizardCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-border bg-card flex flex-col gap-5 rounded-[1.25rem] border p-5 shadow-[0_12px_32px_-18px_rgba(19,26,21,0.14)] lg:p-7">
      {children}
    </div>
  );
}

/** Rótulo permanente + campo + mensagem de erro/ajuda. O campo deve usar `aria-describedby={describedBy(id)}`. */
export function Field({
  id,
  label,
  optional,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  optional?: string;
  error?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-[13.5px] font-bold">
        {label}
        {optional ? (
          <span className="text-muted-foreground font-medium"> {optional}</span>
        ) : null}
      </Label>
      {children}
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-destructive text-[12.5px] font-semibold"
        >
          {error}
        </p>
      ) : null}
      {hint ? (
        <p
          id={`${id}-hint`}
          className="text-muted-foreground text-[12.5px] leading-snug"
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function describedBy(
  id: string,
  hasError: boolean,
  hasHint = false,
): string | undefined {
  const ids = [
    hasError ? `${id}-error` : null,
    hasHint ? `${id}-hint` : null,
  ].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

/** Leva o foco ao primeiro campo com erro depois que o React desenhou as mensagens. */
export function focusFirstInvalid(form: HTMLFormElement | null) {
  requestAnimationFrame(() => {
    form
      ?.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-invalid="true"]',
      )
      ?.focus();
  });
}

/** Barra de ações presa no rodapé: no celular os botões ficam sempre à vista. */
export function WizardActions({
  onBack,
  nextLabel,
  pending,
  disabled,
}: {
  onBack?: () => void;
  nextLabel: string;
  pending?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("onboarding");
  return (
    <div className="bg-background/90 border-border sticky bottom-0 z-10 -mx-5 mt-6 flex gap-3 border-t px-5 py-3.5 backdrop-blur lg:-mx-8 lg:px-8">
      {onBack ? (
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={onBack}
          disabled={pending}
        >
          {t("backStep")}
        </Button>
      ) : null}
      <Button
        type="submit"
        size="lg"
        className="flex-1"
        disabled={pending || disabled}
      >
        {nextLabel}
      </Button>
    </div>
  );
}
