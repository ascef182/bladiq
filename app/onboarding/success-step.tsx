"use client";

import { ArrowUpRight } from "lucide-react";
import { motion } from "motion/react";
import { ConfirmationMark } from "@/app/_components/confirmation-mark";
import { useTranslations } from "next-intl";
import { Button } from "@/app/_components/ui/button";
import { getRootDomain, getTenantUrl } from "@/lib/tenant-host";
import {
  EASE_OUT,
  Rise,
  WIZARD_TOTAL_STEPS,
  WizardShell,
} from "./wizard-parts";

/**
 * Última tela do cadastro: mesma moldura e mesma barra de progresso, agora
 * completa, com o endereço da página em destaque e os próximos passos numa
 * linha do tempo. O check anima só quando a pessoa aceita movimento.
 */
export function SuccessStep({ slug }: { slug: string }) {
  const t = useTranslations("onboarding");
  const steps = t.raw("nextSteps") as string[];

  return (
    <WizardShell step={WIZARD_TOTAL_STEPS} stepName={t("stepNames.done")}>
      <ConfirmationMark className="mb-5" />
      <Rise delay={0.15}>
        <h1 className="mb-2 text-[30px] leading-tight font-extrabold tracking-tight lg:text-[34px]">
          {t("successTitle")}
        </h1>
        <p className="text-muted-foreground mb-6 text-[15px] leading-relaxed">
          {t("successLead")}
        </p>
      </Rise>

      <Rise delay={0.3}>
        <div className="border-border bg-card mb-6 rounded-[1.25rem] border p-5 shadow-[0_12px_32px_-18px_rgba(19,26,21,0.14)] lg:p-6">
          <p className="text-muted-foreground mb-1.5 text-[11px] font-bold tracking-[0.18em] uppercase">
            {t("yourPage")}
          </p>
          <p className="mb-4 font-mono text-lg font-semibold break-all">
            <span className="text-primary">{slug}</span>.{getRootDomain()}
          </p>
          <Button asChild size="lg" className="w-full sm:w-auto">
            <a href={getTenantUrl(slug, "/dashboard")}>
              {t("goToDashboard")}
              <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </Button>
        </div>
      </Rise>

      <h2 className="mb-3 text-[13px] font-bold tracking-[0.18em] uppercase">
        {t("nextStepsTitle")}
      </h2>
      <ol className="mb-6 flex flex-col">
        {steps.map((step, index) => (
          <motion.li
            key={step}
            className="relative flex gap-3.5 pb-5 last:pb-0"
            initial={{ opacity: 0, x: -14 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{
              duration: 0.45,
              ease: EASE_OUT,
              delay: 0.5 + index * 0.14,
            }}
          >
            {index < steps.length - 1 ? (
              <motion.span
                aria-hidden
                className="bg-foreground/20 absolute top-8 bottom-0 left-[15px] w-px origin-top"
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{
                  duration: 0.45,
                  ease: EASE_OUT,
                  delay: 0.6 + index * 0.14,
                }}
              />
            ) : null}
            <span
              aria-hidden
              className="border-primary text-primary bg-card relative grid size-8 shrink-0 place-items-center rounded-full border-[1.5px] text-[13px] font-extrabold"
            >
              {index + 1}
            </span>
            <span className="pt-1 text-[15px] leading-snug font-medium">
              {step}
            </span>
          </motion.li>
        ))}
      </ol>

      <p className="text-muted-foreground text-sm">
        {t("directoryHint")}{" "}
        <a
          href={getTenantUrl(slug, "/dashboard/settings")}
          className="underline underline-offset-4"
        >
          {t("directoryHintLink")}
        </a>
      </p>
    </WizardShell>
  );
}
