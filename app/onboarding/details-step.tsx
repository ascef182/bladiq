"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/app/_components/ui/input";
import { Textarea } from "@/app/_components/ui/textarea";
import { describedBy, Field, WizardCard } from "./wizard-parts";

export interface DetailsStepProps {
  phone: string;
  contactEmail: string;
  description: string;
  legalName: string;
  representedBy: string;
  vatId: string;
  dpaAccepted: boolean;
  errors: { phone?: string; contactEmail?: string; dpaAccepted?: string };
  onChange: (
    field:
      | "phone"
      | "contactEmail"
      | "description"
      | "legalName"
      | "representedBy"
      | "vatId",
    value: string,
  ) => void;
  onDpaChange: (accepted: boolean) => void;
}

/** Passo 3: contatos e apresentação (opcionais), dados da empresa recolhidos e aceite da LGPD. */
export function DetailsStep({
  phone,
  contactEmail,
  description,
  legalName,
  representedBy,
  vatId,
  dpaAccepted,
  errors,
  onChange,
  onDpaChange,
}: DetailsStepProps) {
  const t = useTranslations("onboarding");
  const optional = t("optional");

  return (
    <WizardCard>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="phone"
          label={t("phoneLabel")}
          optional={optional}
          error={errors.phone}
        >
          <Input
            id="phone"
            value={phone}
            onChange={(event) => onChange("phone", event.target.value)}
            placeholder={t("phonePlaceholder")}
            inputMode="tel"
            autoComplete="tel"
            maxLength={40}
            aria-invalid={errors.phone ? true : undefined}
            aria-describedby={describedBy("phone", Boolean(errors.phone))}
          />
        </Field>
        <Field
          id="contact-email"
          label={t("contactEmailLabel")}
          optional={optional}
          error={errors.contactEmail}
        >
          <Input
            id="contact-email"
            type="email"
            value={contactEmail}
            onChange={(event) => onChange("contactEmail", event.target.value)}
            placeholder={t("contactEmailPlaceholder")}
            autoComplete="email"
            aria-invalid={errors.contactEmail ? true : undefined}
            aria-describedby={describedBy(
              "contact-email",
              Boolean(errors.contactEmail),
            )}
          />
        </Field>
      </div>

      <Field id="description" label={t("descriptionLabel")} optional={optional}>
        <Textarea
          id="description"
          value={description}
          onChange={(event) => onChange("description", event.target.value)}
          placeholder={t("descriptionPlaceholder")}
          rows={3}
          maxLength={500}
        />
      </Field>

      <details className="border-border rounded-xl border bg-white px-4 py-3.5 dark:bg-transparent">
        <summary className="cursor-pointer text-sm font-bold">
          {t("impressumLegend")}
        </summary>
        <p className="text-muted-foreground mt-2.5 mb-4 text-[12.5px] leading-snug">
          {t("companyHint")}
        </p>
        <div className="flex flex-col gap-4">
          <Field
            id="legal-name"
            label={t("legalNameLabel")}
            optional={optional}
          >
            <Input
              id="legal-name"
              value={legalName}
              onChange={(event) => onChange("legalName", event.target.value)}
              placeholder={t("legalNamePlaceholder")}
              maxLength={160}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="represented-by"
              label={t("representedByLabel")}
              optional={optional}
            >
              <Input
                id="represented-by"
                value={representedBy}
                onChange={(event) =>
                  onChange("representedBy", event.target.value)
                }
                placeholder={t("representedByPlaceholder")}
                maxLength={160}
              />
            </Field>
            <Field id="vat-id" label={t("vatIdLabel")} optional={optional}>
              <Input
                id="vat-id"
                value={vatId}
                onChange={(event) => onChange("vatId", event.target.value)}
                placeholder={t("vatIdPlaceholder")}
                inputMode="text"
                maxLength={40}
              />
            </Field>
          </div>
        </div>
      </details>

      <div className="flex flex-col gap-1.5">
        <label className="text-muted-foreground flex items-start gap-3 text-[13.5px] leading-snug">
          <input
            type="checkbox"
            className="accent-primary mt-0.5 size-5 shrink-0"
            checked={dpaAccepted}
            onChange={(event) => onDpaChange(event.target.checked)}
            aria-invalid={errors.dpaAccepted ? true : undefined}
            aria-describedby={describedBy("dpa", Boolean(errors.dpaAccepted))}
          />
          <a href="/dpa" target="_blank" rel="noreferrer" className="underline">
            {t("dpaCheckboxLabel")}
          </a>
        </label>
        {errors.dpaAccepted ? (
          <p
            id="dpa-error"
            role="alert"
            className="text-destructive text-[12.5px] font-semibold"
          >
            {errors.dpaAccepted}
          </p>
        ) : null}
      </div>

      <p className="text-muted-foreground text-center text-[12.5px]">
        {t("trialNote")}
      </p>
    </WizardCard>
  );
}
