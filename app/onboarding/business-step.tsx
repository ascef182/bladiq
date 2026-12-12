"use client";

import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Hand,
  Heart,
  PawPrint,
  Plus,
  Scissors,
  Smile,
  type LucideIcon,
} from "lucide-react";
import { Input } from "@/app/_components/ui/input";
import {
  BUSINESS_GROUPS,
  findGroup,
  type BusinessGroupKey,
} from "@/lib/business-taxonomy";
import {
  describedBy,
  EASE_OUT,
  Field,
  SPRING,
  WizardCard,
} from "./wizard-parts";

const GROUP_ICONS: Record<BusinessGroupKey, LucideIcon> = {
  hair: Scissors,
  nails: Hand,
  face: Smile,
  body: Heart,
  pets: PawPrint,
  other: Plus,
};

export interface BusinessStepProps {
  name: string;
  groupKey: BusinessGroupKey | null;
  subcategoryKey: string | null;
  errors: { name?: string; subcategory?: string };
  onNameChange: (value: string) => void;
  onGroupChange: (group: BusinessGroupKey) => void;
  onSubcategoryChange: (key: string) => void;
}

/** Passo 1: nome do negócio, grupo (cartões com ícone) e especialidade (opções do grupo). */
export function BusinessStep({
  name,
  groupKey,
  subcategoryKey,
  errors,
  onNameChange,
  onGroupChange,
  onSubcategoryChange,
}: BusinessStepProps) {
  const t = useTranslations("onboarding");
  const tTaxonomy = useTranslations("businessTaxonomy");
  const group = findGroup(groupKey);

  return (
    <WizardCard>
      <Field id="business-name" label={t("nameLabel")} error={errors.name}>
        <Input
          id="business-name"
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder={t("namePlaceholder")}
          autoComplete="organization"
          maxLength={80}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy("business-name", Boolean(errors.name))}
        />
      </Field>

      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-2.5 text-[13.5px] font-bold">
          {t("categoryLabel")}
        </legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {BUSINESS_GROUPS.map(({ key }, index) => {
            const Icon = GROUP_ICONS[key];
            const selected = key === groupKey;
            return (
              <motion.button
                key={key}
                type="button"
                aria-pressed={selected}
                initial={{ opacity: 0, y: 16, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{
                  duration: 0.45,
                  ease: EASE_OUT,
                  delay: 0.05 * index,
                }}
                whileTap={{ scale: 0.97 }}
                onClick={() => onGroupChange(key)}
                className={`focus-visible:ring-ring/50 group relative flex min-h-[148px] flex-col items-start overflow-hidden rounded-2xl border-[1.5px] p-4 text-left transition-all duration-200 hover:shadow-lg focus-visible:ring-[3px] focus-visible:outline-none ${
                  selected
                    ? "border-primary bg-primary/[0.07] ring-primary/20 shadow-md ring-[3px]"
                    : "border-border bg-card hover:border-primary/50"
                }`}
              >
                <span
                  aria-hidden
                  className="text-muted-foreground/60 absolute top-3.5 right-4 text-[11px] font-bold tracking-[0.18em] tabular-nums"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span
                  aria-hidden
                  className={`mb-4 grid size-12 place-items-center rounded-2xl transition-colors ${
                    selected
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "bg-primary/10 text-primary group-hover:bg-primary/15"
                  }`}
                >
                  <Icon className="size-6" strokeWidth={1.8} />
                </span>
                <span className="text-[15px] leading-tight font-extrabold tracking-tight">
                  {tTaxonomy(`groups.${key}.title`)}
                </span>
                <span className="text-muted-foreground mt-1 text-xs leading-snug">
                  {tTaxonomy(`groups.${key}.hint`)}
                </span>
                <AnimatePresence>
                  {selected ? (
                    <motion.span
                      aria-hidden
                      initial={{ scale: 0, rotate: -40 }}
                      animate={{ scale: 1, rotate: 0 }}
                      exit={{ scale: 0 }}
                      transition={SPRING}
                      className="bg-primary text-primary-foreground absolute right-3.5 bottom-3.5 grid size-5 place-items-center rounded-full"
                    >
                      <Check className="size-3" strokeWidth={3} />
                    </motion.span>
                  ) : null}
                </AnimatePresence>
              </motion.button>
            );
          })}
        </div>

        {group ? (
          <div
            role="group"
            aria-label={t("subcategoryLabel")}
            className="mt-1.5 flex flex-wrap gap-2"
          >
            {group.subcategories.map((sub) => (
              <button
                key={sub.key}
                type="button"
                aria-pressed={sub.key === subcategoryKey}
                onClick={() => onSubcategoryChange(sub.key)}
                className={`focus-visible:ring-ring/50 rounded-full border-[1.5px] px-3.5 py-2 text-[13.5px] font-semibold transition-colors focus-visible:ring-[3px] focus-visible:outline-none ${
                  sub.key === subcategoryKey
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:border-primary/40"
                }`}
              >
                {tTaxonomy(`subcategories.${sub.key}`)}
              </button>
            ))}
          </div>
        ) : null}

        {errors.subcategory ? (
          <p
            role="alert"
            data-invalid="true"
            tabIndex={-1}
            className="text-destructive text-[12.5px] font-semibold"
          >
            {errors.subcategory}
          </p>
        ) : (
          <p className="text-muted-foreground text-[12.5px] leading-snug">
            {t("categoryHint")}
          </p>
        )}
      </fieldset>
    </WizardCard>
  );
}
