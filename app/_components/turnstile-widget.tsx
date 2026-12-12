"use client";

import { useEffect, useRef } from "react";
import {
  TURNSTILE_SITE_KEY,
  registerTurnstileReset,
  setTurnstileToken,
} from "@/lib/turnstile-client";

type TurnstileApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  const existing = document.querySelector<HTMLScriptElement>(
    `script[src="${SCRIPT_SRC}"]`,
  );
  return new Promise((resolve, reject) => {
    const script = existing ?? document.createElement("script");
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => {
        // Sem isso, a próxima tela reaproveitaria um script que já falhou e
        // ficaria esperando para sempre: o login só voltaria com recarga.
        script.remove();
        reject(new Error("turnstile"));
      },
      { once: true },
    );
    if (!existing) {
      script.src = SCRIPT_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
}

/**
 * Desafio anti-robô. Sem a chave pública configurada, não renderiza nada e o
 * servidor também não exige o desafio (lib/turnstile.ts).
 */
export function TurnstileWidget({ className }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let widgetId: string | null = null;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetId = window.turnstile.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          language: document.documentElement.lang || "pt-BR",
          callback: (token: string) => setTurnstileToken(token),
          "expired-callback": () => setTurnstileToken(null),
          "error-callback": () => setTurnstileToken(null),
        });
        registerTurnstileReset(() => {
          if (widgetId) window.turnstile?.reset(widgetId);
        });
      })
      .catch(() => setTurnstileToken(null));
    return () => {
      cancelled = true;
      registerTurnstileReset(null);
      setTurnstileToken(null);
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, []);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={containerRef} className={className} />;
}
