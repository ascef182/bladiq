"use client";

import { Analytics as VercelAnalytics } from "@vercel/analytics/next";
import { redactUrlToken } from "@/lib/redact-url";

export function Analytics() {
  return (
    <VercelAnalytics
      beforeSend={(event) => ({ ...event, url: redactUrlToken(event.url) })}
    />
  );
}
