import { MAX_IMAGE_UPLOAD_BYTES } from "@/lib/media-upload-policy";

/**
 * BLQ-SEC-004 — limite REAL do corpo do upload, aplicado antes de o corpo
 * virar memória. `request.formData()` bufferiza tudo sem teto; esta função
 * recusa pelo Content-Length declarado e, como esse cabeçalho pode faltar
 * (chunked) ou mentir, também conta os bytes lidos do stream e aborta ao
 * passar do limite.
 */

/** Imagem de até 5 MB + folga para as partes do multipart (campos e bordas). */
export const MAX_UPLOAD_BODY_BYTES = MAX_IMAGE_UPLOAD_BYTES + 64 * 1024;

export type LimitedBody =
  | { ok: true; form: FormData }
  | { ok: false; status: 400 | 413; message: string };

const TOO_LARGE: LimitedBody = {
  ok: false,
  status: 413,
  message: "Arquivo grande demais. O limite é de 5 MB.",
};
const INVALID: LimitedBody = {
  ok: false,
  status: 400,
  message: "Requisição inválida.",
};

export async function readLimitedFormData(
  request: Request,
  maxBytes: number = MAX_UPLOAD_BODY_BYTES,
): Promise<LimitedBody> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data"))
    return INVALID;

  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isInteger(length) || length < 0) return INVALID;
    if (length > maxBytes) return TOO_LARGE;
  }
  if (!request.body) return INVALID;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  } catch {
    return INVALID;
  }

  const body = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const form = await new Response(body, {
      headers: { "content-type": contentType },
    }).formData();
    return { ok: true, form };
  } catch {
    return INVALID;
  }
}
