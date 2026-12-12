import { isManagedCloudinaryImageUrl } from "@/lib/media-security";

const GOOGLE_AVATAR_PREFIX = "https://lh3.googleusercontent.com/";
const AVATAR_PATH = "/aparatus/avatars/";

/**
 * Regra única para o campo `User.image`, usada pelo `databaseHooks` do Better
 * Auth e pelo serviço de avatar. Aceita: vazio, foto do Google (login social)
 * ou foto do NOSSO Cloudinary na pasta de avatares. Com `userId`, exige a
 * pasta da própria pessoa. Qualquer outra coisa é recusada, inclusive quando
 * o valor chega pelo endpoint nativo `/api/auth/update-user`.
 */
export function isAllowedUserImage(
  value: string | null | undefined,
  userId?: string,
): boolean {
  if (value == null || value === "") return true;
  if (value.startsWith(GOOGLE_AVATAR_PREFIX)) return true;
  if (!isManagedCloudinaryImageUrl(value)) return false;
  const path = decodeURIComponent(new URL(value).pathname);
  const folder = userId ? `${AVATAR_PATH}${userId}/` : AVATAR_PATH;
  return path.includes(folder) && !path.includes("..");
}
