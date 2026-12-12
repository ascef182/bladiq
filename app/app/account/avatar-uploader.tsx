"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { isAcceptedImageFile } from "@/lib/media-upload-policy";

interface AvatarUploaderProps {
  image: string | null;
  initials: string;
  labels: {
    change: string;
    uploading: string;
    success: string;
    invalid: string;
    error: string;
  };
}

/**
 * Foto de perfil com botão de trocar. O arquivo vai para /api/media/avatar
 * (identidade vem da sessão, validação de tipo, tamanho e assinatura no
 * servidor). Aqui só há a checagem rápida de tipo e tamanho, para dar
 * resposta imediata.
 */
export function AvatarUploader({
  image,
  initials,
  labels,
}: AvatarUploaderProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);

  async function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!isAcceptedImageFile(file)) {
      toast.error(labels.invalid);
      return;
    }
    setPending(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/media/avatar", {
        method: "POST",
        body,
      });
      if (!response.ok) {
        toast.error(labels.error);
        return;
      }
      toast.success(labels.success);
      router.refresh();
    } catch {
      toast.error(labels.error);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative mb-2 size-28">
      <div className="bg-card ring-card size-full overflow-hidden rounded-full shadow-[0_14px_34px_-14px_rgba(19,26,21,0.45)] ring-4">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- foto do Google ou do Cloudinary, fora dos remotePatterns de next/image
          <img
            src={image}
            alt=""
            referrerPolicy="no-referrer"
            className="size-full object-cover"
          />
        ) : (
          <span className="from-primary flex size-full items-center justify-center bg-gradient-to-br to-[var(--fy-800)] text-3xl font-extrabold text-white">
            {initials}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={pending}
        aria-label={pending ? labels.uploading : labels.change}
        className="bg-primary text-primary-foreground ring-background absolute right-0 bottom-0 grid size-10 place-items-center rounded-full shadow-md ring-4 transition-transform active:scale-90 disabled:opacity-70"
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Camera className="size-4" aria-hidden />
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        onChange={onPick}
      />
    </div>
  );
}
