import { APIError, createAuthMiddleware } from "better-auth/api";
import { checkPassword, type PasswordProblem } from "./password-policy";

/** Rotas em que uma senha nova nasce ou muda, e em que campo ela vem. */
const PASSWORD_FIELD_BY_PATH: Record<string, "password" | "newPassword"> = {
  "/sign-up/email": "password",
  "/reset-password": "newPassword",
  "/change-password": "newPassword",
  "/set-password": "newPassword",
};

const CODE_BY_PROBLEM: Record<PasswordProblem, string> = {
  tooShort: "PASSWORD_TOO_SHORT",
  tooLong: "PASSWORD_TOO_LONG",
  tooCommon: "PASSWORD_TOO_COMMON",
  containsEmail: "PASSWORD_CONTAINS_EMAIL",
};

const MESSAGE_BY_PROBLEM: Record<PasswordProblem, string> = {
  tooShort: "A senha precisa ter pelo menos 12 caracteres.",
  tooLong: "A senha pode ter no máximo 128 caracteres.",
  tooCommon: "Essa senha é muito comum. Use uma frase longa ou uma senha sugerida.",
  containsEmail: "A senha não pode conter o seu e-mail.",
};

/**
 * Faz a regra de senha valer no servidor para todos os caminhos que criam ou
 * trocam senha. As telas só orientam; quem protege é este plugin, que também
 * vale para chamadas feitas direto à API.
 */
export function passwordPolicy() {
  return {
    id: "password-policy",
    hooks: {
      before: [
        {
          matcher: (ctx: { path?: string }) => Boolean(ctx.path && ctx.path in PASSWORD_FIELD_BY_PATH),
          handler: createAuthMiddleware(async (ctx) => {
            const field = PASSWORD_FIELD_BY_PATH[ctx.path ?? ""];
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const password = field ? body[field] : undefined;
            if (typeof password !== "string") return; // a validação do próprio Better Auth responde
            const email = typeof body.email === "string" ? body.email : undefined;
            const result = checkPassword(password, { email });
            if (result.ok) return;
            throw new APIError("BAD_REQUEST", {
              code: CODE_BY_PROBLEM[result.reason],
              message: MESSAGE_BY_PROBLEM[result.reason],
            });
          }),
        },
      ],
    },
  };
}
