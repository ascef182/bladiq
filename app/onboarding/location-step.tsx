"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { Check } from "lucide-react";
import { Input } from "@/app/_components/ui/input";
import { lookupCep } from "@/app/_actions/lookup-cep";
import { formatCepInput, normalizeCep, type CepAddress } from "@/lib/br/cep";
import { describedBy, Field, WizardCard } from "./wizard-parts";

type CepState = "idle" | "searching" | "found" | "not_found" | "unavailable";

export interface LocationStepProps {
  postalCode: string;
  city: string;
  addressLine1: string;
  slug: string;
  rootDomain: string;
  errors: {
    postalCode?: string;
    city?: string;
    addressLine1?: string;
    slug?: string;
  };
  onPostalCodeChange: (value: string) => void;
  onCityChange: (value: string) => void;
  onAddressChange: (value: string) => void;
  onSlugChange: (value: string) => void;
  /** Chamado quando o ViaCEP devolve um endereço: o pai decide o que preencher. */
  onCepAddress: (address: CepAddress) => void;
}

/** Passo 2: CEP com preenchimento automático (sempre editável), endereço e prévia da página pública. */
export function LocationStep({
  postalCode,
  city,
  addressLine1,
  slug,
  rootDomain,
  errors,
  onPostalCodeChange,
  onCityChange,
  onAddressChange,
  onSlugChange,
  onCepAddress,
}: LocationStepProps) {
  const t = useTranslations("onboarding");
  const [cepState, setCepState] = useState<CepState>("idle");
  // CEP mais recente digitado: respostas de consultas antigas são descartadas.
  const latestCep = useRef<string | null>(null);

  const { execute } = useAction(lookupCep, {
    onSuccess: ({ data, input }) => {
      if (normalizeCep(input.cep) !== latestCep.current || !data) return;
      if (data.status === "found") {
        onCepAddress(data.address);
        setCepState("found");
      } else {
        setCepState(data.status);
      }
    },
    onError: ({ input }) => {
      if (normalizeCep(input.cep) === latestCep.current)
        setCepState("unavailable");
    },
  });

  function handleCepChange(raw: string) {
    const formatted = formatCepInput(raw);
    onPostalCodeChange(formatted);
    const normalized = normalizeCep(formatted);
    latestCep.current = normalized;
    if (normalized) {
      setCepState("searching");
      execute({ cep: normalized });
    } else {
      setCepState("idle");
    }
  }

  const cepHint = {
    idle: undefined,
    searching: t("cepSearching"),
    found: (
      <span className="text-primary inline-flex items-center gap-1 font-semibold">
        <Check className="size-3.5" aria-hidden /> {t("cepFound")}
      </span>
    ),
    not_found: t("cepNotFound"),
    unavailable: t("cepUnavailable"),
  }[cepState];

  return (
    <WizardCard>
      <div className="grid gap-4 sm:grid-cols-[150px_minmax(0,1fr)]">
        <Field
          id="postal-code"
          label={t("postalCodeLabel")}
          error={errors.postalCode}
        >
          <Input
            id="postal-code"
            value={postalCode}
            onChange={(event) => handleCepChange(event.target.value)}
            placeholder={t("postalCodePlaceholder")}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={9}
            aria-invalid={errors.postalCode ? true : undefined}
            aria-describedby={describedBy(
              "postal-code",
              Boolean(errors.postalCode),
            )}
          />
        </Field>
        <Field id="city" label={t("cityLabel")} error={errors.city}>
          <Input
            id="city"
            value={city}
            onChange={(event) => onCityChange(event.target.value)}
            placeholder={t("cityPlaceholder")}
            autoComplete="address-level2"
            maxLength={80}
            aria-invalid={errors.city ? true : undefined}
            aria-describedby={describedBy("city", Boolean(errors.city))}
          />
        </Field>
      </div>
      {cepHint ? (
        <p
          role="status"
          className="text-muted-foreground -mt-2 text-[12.5px] leading-snug"
        >
          {cepHint}
        </p>
      ) : null}

      <Field
        id="address-line"
        label={t("addressLabel")}
        error={errors.addressLine1}
      >
        <Input
          id="address-line"
          value={addressLine1}
          onChange={(event) => onAddressChange(event.target.value)}
          placeholder={t("addressPlaceholder")}
          autoComplete="street-address"
          maxLength={120}
          aria-invalid={errors.addressLine1 ? true : undefined}
          aria-describedby={describedBy(
            "address-line",
            Boolean(errors.addressLine1),
          )}
        />
      </Field>

      <Field
        id="slug"
        label={t("slugLabel")}
        error={errors.slug}
        hint={t("slugHint")}
      >
        <div className="border-input focus-within:ring-ring/50 rounded-input dark:bg-input/30 flex items-center overflow-hidden border bg-white focus-within:ring-[3px]">
          <Input
            id="slug"
            value={slug}
            onChange={(event) => onSlugChange(event.target.value)}
            placeholder={t("slugPlaceholder")}
            autoCapitalize="none"
            spellCheck={false}
            maxLength={40}
            className="rounded-none border-0 shadow-none focus-visible:ring-0"
            aria-invalid={errors.slug ? true : undefined}
            aria-describedby={describedBy("slug", Boolean(errors.slug), true)}
          />
          <span className="bg-muted text-muted-foreground border-border self-stretch border-l px-3.5 py-2 text-sm whitespace-nowrap">
            .{rootDomain}
          </span>
        </div>
      </Field>

      <p className="border-primary/20 bg-primary/5 text-foreground rounded-xl border px-4 py-3 text-sm">
        {t("slugPreview")}{" "}
        <b className="font-bold break-all">
          {slug || "seu-negocio"}.{rootDomain}
        </b>
      </p>
    </WizardCard>
  );
}
