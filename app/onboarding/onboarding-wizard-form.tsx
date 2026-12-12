"use client";

import type { SellablePlan } from "@/lib/billing/plan-limits";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";
import { firstValidationMessage } from "@/lib/validation-message";
import { createOrganization } from "@/app/_actions/create-organization";
import { getVisitorId } from "@/lib/fingerprint-client";
import { getRootDomain } from "@/lib/tenant-host";
import {
  categoryForSubcategory,
  isSubcategoryOfGroup,
  type BusinessGroupKey,
} from "@/lib/business-taxonomy";
import type { CepAddress } from "@/lib/br/cep";
import {
  sanitizeSlugInput,
  slugFromName,
  validateBusinessStep,
  validateDetailsStep,
  validateLocationStep,
  type OnboardingErrorKey,
} from "@/lib/onboarding-validation";
import { BusinessStep } from "./business-step";
import { SuccessStep } from "./success-step";
import { LocationStep } from "./location-step";
import { DetailsStep, type DetailsStepProps } from "./details-step";
import {
  focusFirstInvalid,
  WizardActions,
  WizardHeading,
  WizardShell,
} from "./wizard-parts";

type Step = 1 | 2 | 3;
type StepErrors = Partial<Record<string, OnboardingErrorKey>>;

/**
 * Três passos, todos no mesmo estado: voltar e avançar nunca apaga o que a
 * pessoa já preencheu. (1) negócio e categoria, (2) localização e endereço
 * da página, (3) contatos, dados da empresa e aceite. Os dados da empresa
 * entram aqui, e não só depois no painel, para a página pública de dados da
 * empresa já nascer preenchida (Brasil, countryCode "BR", ver PRODUCT.md).
 * A validação do navegador só dá resposta rápida; o servidor revalida tudo.
 */
export function OnboardingWizardForm({
  sessionId,
  intendedPlan,
  referralCode,
}: {
  sessionId?: string;
  intendedPlan?: SellablePlan;
  referralCode?: string;
}) {
  const t = useTranslations("onboarding");
  const tCommon = useTranslations("common");
  const [step, setStep] = useState<Step>(1);
  const [errors, setErrors] = useState<StepErrors>({});
  const formRef = useRef<HTMLFormElement>(null);

  const [name, setName] = useState("");
  const [groupKey, setGroupKey] = useState<BusinessGroupKey | null>(null);
  const [subcategoryKey, setSubcategoryKey] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [postalCode, setPostalCode] = useState("");
  const [city, setCity] = useState("");
  const [addressLine1, setAddressLine1] = useState("");

  const [phone, setPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [description, setDescription] = useState("");
  const [legalName, setLegalName] = useState("");
  const [representedBy, setRepresentedBy] = useState("");
  const [vatId, setVatId] = useState("");
  const [dpaAccepted, setDpaAccepted] = useState(false);

  const [createdSlug, setCreatedSlug] = useState<string | null>(null);

  const { execute, isPending } = useAction(createOrganization, {
    onSuccess: ({ data }) => {
      if (data) setCreatedSlug(data.slug);
    },
    onError: ({ error }) => {
      toast.error(
        error.serverError ??
          firstValidationMessage(error.validationErrors) ??
          tCommon("error"),
      );
    },
  });

  const clearError = (field: string) =>
    setErrors((current) => ({ ...current, [field]: undefined }));
  const text = (key: OnboardingErrorKey | undefined) =>
    key ? t(`errors.${key}`) : undefined;

  function failWith(found: StepErrors): boolean {
    const hasErrors = Object.values(found).some(Boolean);
    setErrors(found);
    if (hasErrors) focusFirstInvalid(formRef.current);
    return hasErrors;
  }

  function submitBusiness() {
    if (failWith(validateBusinessStep({ name, groupKey, subcategoryKey })))
      return;
    setStep(2);
  }

  function submitLocation() {
    const cleanSlug = slugFromName(slug);
    setSlug(cleanSlug);
    if (
      failWith(
        validateLocationStep({
          postalCode,
          city,
          addressLine1,
          slug: cleanSlug,
        }),
      )
    )
      return;
    setStep(3);
  }

  async function submitDetails() {
    if (failWith(validateDetailsStep({ phone, contactEmail, dpaAccepted })))
      return;
    const category = categoryForSubcategory(subcategoryKey);
    if (!category) return;
    const visitorId = await getVisitorId();
    execute({
      name: name.trim(),
      category,
      slug,
      addressLine1: addressLine1.trim(),
      postalCode,
      city: city.trim(),
      sessionId,
      intendedPlan,
      dpaAccepted: true,
      phone: phone.trim() || undefined,
      description: description.trim() || undefined,
      legalName: legalName.trim() || name.trim(),
      representedBy: representedBy.trim() || undefined,
      contactEmail: contactEmail.trim() || undefined,
      country: "BR",
      vatId: vatId.trim() || undefined,
      visitorId: visitorId ?? undefined,
      referralCode: referralCode || undefined,
    });
  }

  function handleNameChange(value: string) {
    setName(value);
    clearError("name");
    if (!slugTouched) setSlug(slugFromName(value));
  }

  function handleGroupChange(group: BusinessGroupKey) {
    setGroupKey(group);
    clearError("subcategory");
    if (!isSubcategoryOfGroup(group, subcategoryKey)) setSubcategoryKey(null);
  }

  function handleCepAddress(address: CepAddress) {
    setCity(address.city);
    clearError("city");
    clearError("postalCode");
    // Só sugere a rua quando o campo está vazio: nunca sobrescreve o que a pessoa digitou.
    if (!addressLine1.trim() && address.street) {
      setAddressLine1(`${address.street}, `);
      clearError("addressLine1");
    }
  }

  const handleDetailChange: DetailsStepProps["onChange"] = (field, value) => {
    clearError(field);
    const setters = {
      phone: setPhone,
      contactEmail: setContactEmail,
      description: setDescription,
      legalName: setLegalName,
      representedBy: setRepresentedBy,
      vatId: setVatId,
    } as const;
    setters[field](value);
  };

  if (createdSlug) return <SuccessStep slug={createdSlug} />;

  const stepName = t(
    `stepNames.${step === 1 ? "business" : step === 2 ? "location" : "details"}`,
  );

  return (
    <WizardShell step={step} stepName={stepName}>
      <form
        ref={formRef}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (step === 1) submitBusiness();
          else if (step === 2) submitLocation();
          else void submitDetails();
        }}
      >
        {step === 1 ? (
          <>
            <WizardHeading
              title={t("businessTitle")}
              lead={t("businessLead")}
            />
            <BusinessStep
              name={name}
              groupKey={groupKey}
              subcategoryKey={subcategoryKey}
              errors={{
                name: text(errors.name),
                subcategory: text(errors.subcategory),
              }}
              onNameChange={handleNameChange}
              onGroupChange={handleGroupChange}
              onSubcategoryChange={(key) => {
                setSubcategoryKey(key);
                clearError("subcategory");
              }}
            />
            <WizardActions nextLabel={t("nextStep")} />
          </>
        ) : null}

        {step === 2 ? (
          <>
            <WizardHeading
              title={t("locationTitle")}
              lead={t("locationLead")}
            />
            <LocationStep
              postalCode={postalCode}
              city={city}
              addressLine1={addressLine1}
              slug={slug}
              rootDomain={getRootDomain()}
              errors={{
                postalCode: text(errors.postalCode),
                city: text(errors.city),
                addressLine1: text(errors.addressLine1),
                slug: text(errors.slug),
              }}
              onPostalCodeChange={(value) => {
                setPostalCode(value);
                clearError("postalCode");
              }}
              onCityChange={(value) => {
                setCity(value);
                clearError("city");
              }}
              onAddressChange={(value) => {
                setAddressLine1(value);
                clearError("addressLine1");
              }}
              onSlugChange={(value) => {
                setSlugTouched(true);
                setSlug(sanitizeSlugInput(value));
                clearError("slug");
              }}
              onCepAddress={handleCepAddress}
            />
            <WizardActions
              onBack={() => setStep(1)}
              nextLabel={t("nextStep")}
            />
          </>
        ) : null}

        {step === 3 ? (
          <>
            <WizardHeading title={t("detailsTitle")} lead={t("detailsLead")} />
            <DetailsStep
              phone={phone}
              contactEmail={contactEmail}
              description={description}
              legalName={legalName}
              representedBy={representedBy}
              vatId={vatId}
              dpaAccepted={dpaAccepted}
              errors={{
                phone: text(errors.phone),
                contactEmail: text(errors.contactEmail),
                dpaAccepted: text(errors.dpaAccepted),
              }}
              onChange={handleDetailChange}
              onDpaChange={(accepted) => {
                setDpaAccepted(accepted);
                clearError("dpaAccepted");
              }}
            />
            <WizardActions
              onBack={() => setStep(2)}
              nextLabel={isPending ? t("submitting") : t("submit")}
              pending={isPending}
            />
          </>
        ) : null}
      </form>
    </WizardShell>
  );
}
