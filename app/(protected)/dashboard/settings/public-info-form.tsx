"use client";

import { useState } from "react";
import { useAction } from "next-safe-action/hooks";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { updateLocation } from "@/app/_actions/manage-operations";
import { Button } from "@/app/_components/ui/button";
import { Input } from "@/app/_components/ui/input";
import { Label } from "@/app/_components/ui/label";

type Location = {
  id: string;
  addressLine1: string;
  postalCode: string;
  city: string;
  phone: string;
  description: string;
};

const FIELDS = [
  { name: "addressLine1", labelKey: "publicAddress", required: true, maxLength: 160 },
  { name: "postalCode", labelKey: "publicPostalCode", required: true, maxLength: 12 },
  { name: "city", labelKey: "publicCity", required: true, maxLength: 80 },
  { name: "phone", labelKey: "publicPhone", required: false, maxLength: 40 },
  { name: "description", labelKey: "publicDescription", required: false, maxLength: 280 },
] as const;

/** O que o dono cadastra aqui é o que o cliente vê na página do negócio. */
export function PublicInfoForm({ location }: { location: Location }) {
  const t = useTranslations("dashboard.settings");
  const [values, setValues] = useState(location);
  const action = useAction(updateLocation, {
    onSuccess: () => toast.success(t("publicInfoSaved")),
    onError: ({ error }) => toast.error(error.serverError ?? t("publicInfoError")),
  });

  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        action.execute(values);
      }}
    >
      {FIELDS.map((field) => (
        <div
          key={field.name}
          className={`grid gap-1.5 ${field.name === "addressLine1" || field.name === "description" ? "sm:col-span-2" : ""}`}
        >
          <Label htmlFor={`${location.id}-${field.name}`}>{t(field.labelKey)}</Label>
          <Input
            id={`${location.id}-${field.name}`}
            value={values[field.name]}
            required={field.required}
            maxLength={field.maxLength}
            onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))}
          />
        </div>
      ))}
      <Button type="submit" className="justify-self-start" disabled={action.isPending}>
        {action.isPending ? t("publicInfoSaving") : t("publicInfoSave")}
      </Button>
    </form>
  );
}
