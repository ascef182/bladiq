import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  badRequest,
  forbidden,
  tooManyRequests,
  unauthorized,
} from "@/lib/http-errors";
import { isSameSiteOrigin } from "@/lib/http-origin";
import { destroyCloudinaryImages } from "@/lib/cloudinary";
import { readLimitedFormData } from "@/lib/media-upload-body";
import { isAcceptedImageFile } from "@/lib/media-upload-policy";
import { hasValidImageSignature } from "@/lib/image-signature";
import {
  avatarFolderFor,
  avatarPublicIdFromUrl,
  setUserAvatar,
} from "@/lib/services/avatar-service";
import { logger } from "@/lib/logger";

/**
 * Troca de foto de perfil de quem está logado (cliente ou dono). A identidade
 * vem SEMPRE da sessão: nunca de campo do formulário. O envio vai para a pasta
 * da própria pessoa no Cloudinary e o endereço é gravado em User.image.
 */
export async function POST(request: Request) {
  if (!isSameSiteOrigin(request.headers.get("origin")))
    return forbidden("Origem não permitida.");
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return unauthorized();
  const userId = session.user.id;
  const previousImage = session.user.image;

  const { allowed } = await checkRateLimit(`avatar-upload:${userId}`, {
    windowSeconds: 60 * 60,
    max: 10,
  });
  if (!allowed)
    return tooManyRequests(
      "Muitas trocas de foto. Tente novamente mais tarde.",
    );

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret)
    return NextResponse.json(
      { error: "Upload de imagens não está configurado." },
      { status: 503 },
    );

  const body = await readLimitedFormData(request);
  if (!body.ok)
    return NextResponse.json({ error: body.message }, { status: body.status });
  const file = body.form.get("file");
  if (
    !(file instanceof File) ||
    !isAcceptedImageFile(file) ||
    !(await hasValidImageSignature(file))
  )
    return badRequest("Envie uma imagem JPEG, PNG ou WebP válida de até 5 MB.");

  const folder = avatarFolderFor(userId);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHash("sha256")
    .update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`)
    .digest("hex");
  const upload = new FormData();
  upload.set("file", file);
  upload.set("folder", folder);
  upload.set("timestamp", String(timestamp));
  upload.set("api_key", apiKey);
  upload.set("signature", signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    { method: "POST", body: upload },
  );
  if (!response.ok)
    return NextResponse.json(
      { error: "O provedor de imagens recusou o envio." },
      { status: 502 },
    );
  const data = (await response.json()) as {
    secure_url: string;
    public_id: string;
  };

  try {
    await setUserAvatar(userId, {
      url: data.secure_url,
      publicId: data.public_id,
    });
  } catch (error) {
    logger({ userId }).error(
      { err: error },
      "avatar: resposta do provedor rejeitada",
    );
    return NextResponse.json(
      { error: "Resposta inválida do provedor de imagens." },
      { status: 502 },
    );
  }

  // Foto anterior: some do Cloudinary (LGPD). Falhar aqui não derruba a
  // troca, que já valeu; só fica registrado.
  const previousPublicId = avatarPublicIdFromUrl(userId, previousImage);
  if (previousPublicId && previousPublicId !== data.public_id) {
    try {
      await destroyCloudinaryImages([previousPublicId]);
    } catch (error) {
      logger({ userId }).warn(
        { errName: error instanceof Error ? error.name : "unknown" },
        "avatar: não foi possível apagar a foto anterior",
      );
    }
  }
  return NextResponse.json({ url: data.secure_url });
}
