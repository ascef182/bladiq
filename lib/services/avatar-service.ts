import { destroyCloudinaryFolder } from "@/lib/cloudinary";
import { isManagedCloudinaryImageUrl } from "@/lib/media-security";
import { auth } from "@/lib/auth";

/** Pasta do Cloudinary exclusiva de cada pessoa. */
export function avatarFolderFor(userId: string): string {
  return `aparatus/avatars/${userId}`;
}

/**
 * publicId (no Cloudinary) de uma foto que está na pasta desta pessoa, ou
 * null para foto do Google, de outra pessoa ou de fora. Serve para apagar a
 * foto antiga na troca, sem nunca mirar em arquivo que não seja dela.
 */
export function avatarPublicIdFromUrl(
  userId: string,
  url: string | null | undefined,
): string | null {
  if (!url || !isManagedCloudinaryImageUrl(url)) return null;
  const folder = `${avatarFolderFor(userId)}/`;
  const path = decodeURIComponent(new URL(url).pathname);
  const start = path.indexOf(`/${folder}`);
  if (start === -1) return null;
  const publicId = path.slice(start + 1).replace(/\.[A-Za-z0-9]+$/, "");
  return publicId.startsWith(folder) && !publicId.includes("..")
    ? publicId
    : null;
}

/**
 * Grava a foto de perfil. Valida no servidor, mesmo vindo da nossa própria
 * rota: o endereço tem de ser do Cloudinary configurado e a imagem tem de
 * estar na pasta da própria pessoa.
 */
export async function setUserAvatar(
  userId: string,
  image: { url: string; publicId: string },
): Promise<void> {
  const folder = `${avatarFolderFor(userId)}/`;
  if (
    !isManagedCloudinaryImageUrl(image.url) ||
    !image.publicId.startsWith(folder) ||
    !new URL(image.url).pathname.includes(`/${folder}`)
  ) {
    throw new Error("Imagem de perfil inválida.");
  }
  // Pelo Better Auth, e não direto no banco: só ele reescreve a cópia do
  // usuário guardada nas sessões no Redis. Sem isso a foto nova só aparece
  // no próximo login.
  const context = await auth.$context;
  await context.internalAdapter.updateUser(userId, { image: image.url });
}

/**
 * Eliminação de dados (LGPD, Art. 18, VI): apaga a pasta de avatares da pessoa
 * no Cloudinary e limpa User.image (inclusive a foto do Google, que também é
 * dado pessoal guardado por nós). Se o Cloudinary falhar, LANÇA antes de
 * limpar o campo: a pessoa pode tentar de novo sem perder o caminho até os
 * arquivos.
 */
export async function eraseUserAvatar(
  userId: string,
  deps: { destroyFolder?: (prefix: string) => Promise<void> } = {},
): Promise<void> {
  const destroyFolder = deps.destroyFolder ?? destroyCloudinaryFolder;
  await destroyFolder(`${avatarFolderFor(userId)}/`);
  const context = await auth.$context;
  await context.internalAdapter.updateUser(userId, { image: null });
}
