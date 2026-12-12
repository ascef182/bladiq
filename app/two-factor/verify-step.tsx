"use client";

import { TwoFactorVerifyForm } from "@/app/_components/two-factor-verify-form";

export function VerifyStep({ next }: { next: string }) {
  return <TwoFactorVerifyForm onVerified={() => window.location.assign(next)} />;
}
