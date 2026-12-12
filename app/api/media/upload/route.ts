import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getMembership } from "@/lib/services/member-service";
import {
  getOrganizationBySlug,
  isAccessExpired,
} from "@/lib/services/organization-service";
import { hasPermission } from "@/lib/auth/permissions";
import { resolveTenantSlug } from "@/lib/tenant-host";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  badRequest,
  forbidden,
  tooManyRequests,
  unauthorized,
} from "@/lib/http-errors";
import { verifyBookingUploadToken } from "@/lib/booking-upload-token";
import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/tenant-context";
import {
  MAX_BOOKING_REFERENCE_PHOTOS,
  isAcceptedImageFile,
} from "@/lib/media-upload-policy";
import {
  consumeBookingUploadGrant,
  releaseBookingUploadGrant,
} from "@/lib/services/upload-grant-service";
import { readLimitedFormData } from "@/lib/media-upload-body";
import { hasValidImageSignature } from "@/lib/image-signature";

/**
 * Tudo que dá para recusar sem gastar nada: configuração do provedor e o próprio
 * arquivo (tipo, tamanho, assinatura). Roda ANTES de consumir o grant, para uma
 * foto inválida ou um provedor sem configuração não queimar o grant do cliente.
 */
async function uploadNotReady(file: FormDataEntryValue | null) {
  if (
    !process.env.CLOUDINARY_CLOUD_NAME ||
    !process.env.CLOUDINARY_API_KEY ||
    !process.env.CLOUDINARY_API_SECRET
  )
    return NextResponse.json(
      { error: "Upload de imagens não está configurado." },
      { status: 503 },
    );
  if (
    !(file instanceof File) ||
    !isAcceptedImageFile(file) ||
    !(await hasValidImageSignature(file))
  )
    return badRequest("Envie uma imagem JPEG, PNG ou WebP válida de até 5 MB.");
  return null;
}

export async function POST(request: Request) {
  const requestHeaders = await headers();
  const slug = resolveTenantSlug(requestHeaders.get("host"));
  if (!slug) return unauthorized();
  const organization = await getOrganizationBySlug(slug);
  if (!organization) return unauthorized();
  // BLQ-SEC-007: mesma regra das actions (lib/safe-action.ts): organização
  // suspensa, encerrada ou com acesso expirado não recebe upload, nem de
  // staff nem do cliente final.
  if (
    organization.status === "SUSPENDED" ||
    organization.status === "CHURNED" ||
    isAccessExpired(organization)
  )
    return forbidden("Organização indisponível.");

  const ip = await getClientIp();
  const { allowed } = await checkRateLimit(
    `media-upload:${ip}:${organization.id}`,
    {
      windowSeconds: 60 * 60,
      max: 20,
    },
  );
  if (!allowed)
    return tooManyRequests("Muitos uploads. Tente novamente mais tarde.");

  // BLQ-SEC-004: o rate limit acima roda antes; aqui o corpo é lido com teto
  // (Content-Length e bytes reais), nunca com request.formData() sem limite.
  const body = await readLimitedFormData(request);
  if (!body.ok)
    return NextResponse.json({ error: body.message }, { status: body.status });
  const form = body.form;
  const file = form.get("file");
  const kindRaw = form.get("kind");
  const kind =
    kindRaw === "cover"
      ? "cover"
      : kindRaw === "booking-reference"
        ? "booking-reference"
        : "service";

  let folder: string;
  // Grant gasto por esta requisição; devolvido no finally se a foto não for gravada.
  let heldGrant: { bookingId: string; grant: string } | null = null;
  if (kind === "booking-reference") {
    // Cliente final anônimo (agendamento público) -- sem sessão de staff.
    // Autorização vem do token assinado amarrado ao bookingId (ver
    // lib/booking-upload-token.ts), não de RBAC/membership.
    const bookingId = form.get("bookingId");
    const token = form.get("token");
    const expiresAt = Number(form.get("expiresAt"));
    if (
      typeof bookingId !== "string" ||
      typeof token !== "string" ||
      !bookingId ||
      !token
    )
      return badRequest("Dados de upload inválidos.");
    if (!verifyBookingUploadToken(bookingId, expiresAt, token))
      return unauthorized();
    const booking = await runWithTenant(organization.id, () =>
      db.booking.findUnique({ where: { id: bookingId }, select: { id: true } }),
    );
    // findUnique já é escopado por tenant (RLS + middleware) -- null aqui
    // cobre tanto "não existe" quanto "existe mas é de outra organização".
    if (!booking) return unauthorized();
    const attached = await runWithTenant(organization.id, () =>
      db.bookingAttachment.count({ where: { bookingId } }),
    );
    if (attached >= MAX_BOOKING_REFERENCE_PHOTOS)
      return badRequest(
        "Limite de fotos de referência desta reserva atingido.",
      );
    // BLQ-SEC-008: além do token assinado, cada foto exige um grant de USO
    // ÚNICO, consumido por UPDATE condicional (atômico): replay, reuso e corrida
    // entre requisições simultâneas nunca passam. Antes de gastar, valida tudo
    // que dá para validar (arquivo e configuração); depois de gastar, o grant
    // volta se a foto não for gravada (ver o finally abaixo).
    const grant = form.get("grant");
    if (typeof grant !== "string" || !grant) return unauthorized();
    const notReady = await uploadNotReady(file);
    if (notReady) return notReady;
    const consumed = await runWithTenant(organization.id, () =>
      consumeBookingUploadGrant(bookingId, grant),
    );
    if (!consumed) return unauthorized();
    heldGrant = { bookingId, grant };
    folder = `aparatus/${organization.id}/bookings/${bookingId}`;
  } else {
    const session = await auth.api.getSession({ headers: requestHeaders });
    const membership = session?.user
      ? await getMembership(organization.id, session.user.id)
      : null;
    const requiredPermission: Parameters<typeof hasPermission>[1] =
      kind === "cover" ? { settings: ["manage"] } : { service: ["manage"] };
    if (!membership || !hasPermission(membership.role, requiredPermission))
      return forbidden();
    folder = `aparatus/${organization.id}/${kind === "cover" ? "branding" : "services"}`;
  }

  let uploaded = false;
  try {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret)
      return NextResponse.json(
        { error: "Upload de imagens não está configurado." },
        { status: 503 },
      );
    if (
      !(file instanceof File) ||
      !isAcceptedImageFile(file) ||
      !(await hasValidImageSignature(file))
    )
      return badRequest(
        "Envie uma imagem JPEG, PNG ou WebP válida de até 5 MB.",
      );
    const timestamp = Math.floor(Date.now() / 1000);
    // SHA-256, não o SHA-1 que é o default dos SDKs do Cloudinary: a assinatura
    // é uma construção secret-suffix (H(mensagem || segredo)), e colisão em
    // SHA-1 é prática hoje -- CodeQL sinaliza como js/weak-cryptographic-algorithm
    // high. A conta do Cloudinary aceita SHA-1 e SHA-256 por padrão, então a
    // troca não exige mudança no painel; só quebraria numa conta que tenha
    // pedido explicitamente SHA-1 exclusivo.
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
    const uploadedUrl = new URL(data.secure_url);
    if (
      uploadedUrl.protocol !== "https:" ||
      uploadedUrl.hostname !== "res.cloudinary.com" ||
      !uploadedUrl.pathname.startsWith(`/${cloudName}/`)
    ) {
      return NextResponse.json(
        { error: "Resposta inválida do provedor de imagens." },
        { status: 502 },
      );
    }
    if (kind === "booking-reference") {
      const bookingId = form.get("bookingId") as string;
      await runWithTenant(organization.id, () =>
        db.bookingAttachment.create({
          data: {
            bookingId,
            organizationId: organization.id,
            url: data.secure_url,
            publicId: data.public_id,
          },
        }),
      );
    }
    uploaded = true;
    return NextResponse.json({
      url: data.secure_url,
      publicId: data.public_id,
    });
  } finally {
    if (!uploaded && heldGrant) {
      const held = heldGrant;
      await runWithTenant(organization.id, () =>
        releaseBookingUploadGrant(held.bookingId, held.grant),
      );
    }
  }
}
