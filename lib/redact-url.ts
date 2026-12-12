/**
 * Os links de status da reserva e da fila de espera autorizam pelo `token` na
 * URL. Nada que saia para telemetria (Analytics, Sentry) pode levá-lo.
 */
export function redactUrlToken(url: string): string {
  return url.replace(/((?:^|[?&])token=)[^&#]*/g, "$1redacted");
}
