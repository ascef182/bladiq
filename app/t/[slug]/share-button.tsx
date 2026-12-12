"use client";

import { Share2 } from "lucide-react";
import { toast } from "sonner";

/** Copia sem a API moderna (que exige https): textarea temporária + execCommand. */
function copyWithSelection(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

async function copyLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return copyWithSelection(url);
  }
}

/**
 * Compartilha a página. Ordem: menu nativo do aparelho; copiar o link; e, se
 * nada disso funcionar, mostra o link para a pessoa copiar à mão.
 */
export function ShareButton({
  url,
  title,
  label,
  copiedLabel,
  className,
}: {
  url: string;
  title: string;
  label: string;
  copiedLabel: string;
  className: string;
}) {
  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        // Fechar o menu sem escolher não é erro; qualquer outra falha cai na cópia.
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    if (await copyLink(url)) toast.success(copiedLabel);
    else toast.message(url, { duration: 15_000 });
  }

  return (
    <button type="button" onClick={share} className={className}>
      <Share2 className="size-5 text-primary" aria-hidden="true" />
      {label}
    </button>
  );
}
