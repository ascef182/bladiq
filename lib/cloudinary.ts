import { createHash } from "node:crypto";

/**
 * Assinatura de requisições à API da Cloudinary: parâmetros em ordem
 * alfabética, "chave=valor" unidos por "&", mais o segredo da conta, em
 * SHA-256 (o upload em app/api/media/upload/route.ts usa o mesmo algoritmo).
 */
export function signCloudinaryParams(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha256").update(`${toSign}${apiSecret}`).digest("hex");
}

/**
 * Apaga imagens da Cloudinary pelo public_id (usado na eliminação de dados do
 * titular, LGPD Art. 18, VI: foto de referência de reserva pode mostrar o
 * rosto da pessoa). "not found" conta como sucesso, porque o objetivo é a
 * imagem não existir mais e a chamada precisa poder ser repetida. Qualquer
 * outra resposta LANÇA: quem chama não deve concluir a eliminação achando que
 * apagou uma imagem que continua lá.
 */
export async function destroyCloudinaryImages(
  publicIds: string[],
): Promise<void> {
  if (publicIds.length === 0) return;
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret)
    throw new Error(
      "Cloudinary não configurado: não é possível apagar as imagens.",
    );

  for (const publicId of publicIds) {
    const timestamp = Math.floor(Date.now() / 1000);
    const form = new FormData();
    form.set("public_id", publicId);
    form.set("timestamp", String(timestamp));
    form.set("api_key", apiKey);
    form.set(
      "signature",
      signCloudinaryParams({ public_id: publicId, timestamp }, apiSecret),
    );
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`,
      { method: "POST", body: form },
    );
    if (!response.ok)
      throw new Error(
        `Cloudinary recusou apagar a imagem (HTTP ${response.status}).`,
      );
    const { result } = (await response.json()) as { result?: string };
    if (result !== "ok" && result !== "not found")
      throw new Error(
        `Cloudinary não apagou a imagem (resultado: ${result ?? "desconhecido"}).`,
      );
  }
}

/**
 * Apaga TODAS as imagens de um prefixo (pasta) pela Admin API. Usado na
 * eliminação de dados para limpar a pasta de avatares de uma pessoa, inclusive
 * arquivos que sobraram de trocas antigas. Falha LANÇA (fail-closed), como em
 * destroyCloudinaryImages. A API apaga em lotes: repete enquanto vier `partial`.
 */
export async function destroyCloudinaryFolder(prefix: string): Promise<void> {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret)
    throw new Error(
      "Cloudinary não configurado: não é possível apagar as imagens.",
    );
  if (!prefix.endsWith("/") || prefix.length < 4)
    throw new Error("Prefixo de pasta inválido.");

  const authorization = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`;
  const MAX_ROUNDS = 20;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const url = `https://api.cloudinary.com/v1_1/${cloudName}/resources/image/upload?prefix=${encodeURIComponent(prefix)}`;
    const response = await fetch(url, {
      method: "DELETE",
      headers: { Authorization: authorization },
    });
    if (!response.ok)
      throw new Error(
        `Cloudinary recusou apagar a pasta (HTTP ${response.status}).`,
      );
    const { partial } = (await response.json()) as { partial?: boolean };
    if (!partial) return;
  }
  throw new Error("Cloudinary não terminou de apagar a pasta.");
}
