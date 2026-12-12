/**
 * Rede de segurança do logger: a regra continua sendo registrar só IDs, mas se
 * um objeto com dado pessoal ou segredo chegar ao log, o valor sai mascarado.
 */
const SENSITIVE_KEYS = [
  "email",
  "phone",
  "password",
  "newPassword",
  "token",
  "secret",
  "authorization",
  "cookie",
];

export const REDACT_OPTIONS = {
  paths: SENSITIVE_KEYS.flatMap((key) => [key, `*.${key}`]),
  censor: "[oculto]",
};
