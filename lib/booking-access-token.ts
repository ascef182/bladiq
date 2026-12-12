import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Acesso à página de status de UMA reserva sem sessão (convidado que volta do
 * Stripe). Mesmo padrão de lib/waitlist-claim-token.ts: HMAC com
 * BETTER_AUTH_SECRET, amarrado ao id e à validade, com prefixo próprio para um
 * token não servir no lugar de outro. O id da reserva sozinho nunca basta.
 */
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sign(bookingId: string, expiresAt: number): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET não configurado");
  return createHmac("sha256", secret)
    .update(`booking-access:${bookingId}:${expiresAt}`)
    .digest("hex");
}

export function createBookingAccessToken(
  bookingId: string,
  expiresAt = Date.now() + TOKEN_TTL_MS,
): { token: string; expiresAt: number } {
  return { token: sign(bookingId, expiresAt), expiresAt };
}

export function verifyBookingAccessToken(
  bookingId: string,
  expiresAt: number,
  token: string,
): boolean {
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
  const expected = Buffer.from(sign(bookingId, expiresAt));
  const provided = Buffer.from(token);
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

/** `validFrom` fixo produz sempre o mesmo link (parâmetros idempotentes no Stripe). */
export function bookingStatusPath(
  bookingId: string,
  validFrom = Date.now(),
): string {
  const { token, expiresAt } = createBookingAccessToken(
    bookingId,
    validFrom + TOKEN_TTL_MS,
  );
  return `/booking/status?booking=${bookingId}&expires=${expiresAt}&token=${token}`;
}
