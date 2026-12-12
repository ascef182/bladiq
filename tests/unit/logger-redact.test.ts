import { describe, expect, test } from "vitest";
import pino from "pino";
import { REDACT_OPTIONS } from "@/lib/log-redaction";

function capture(write: (log: pino.Logger) => void): string {
  let out = "";
  const log = pino(
    { redact: REDACT_OPTIONS },
    { write: (line: string) => void (out += line) },
  );
  write(log);
  return out;
}

describe("redação de dados sensíveis no log", () => {
  test("esconde e-mail, telefone, senha, token e cookie, no topo e um nível abaixo", () => {
    const line = capture((log) =>
      log.info(
        {
          email: "a@example.com",
          phone: "11999990000",
          err: { password: "segredo-1", token: "segredo-2" },
          headers: { cookie: "segredo-3", authorization: "segredo-4" },
        },
        "teste",
      ),
    );

    for (const secret of ["a@example.com", "11999990000", "segredo-1", "segredo-2", "segredo-3", "segredo-4"]) {
      expect(line).not.toContain(secret);
    }
  });

  test("esconde também o que vem em logger filho e mantém os ids", () => {
    const line = capture((log) =>
      log.child({ email: "b@example.com", bookingId: "bk_123" }).warn({}, "teste"),
    );

    expect(line).not.toContain("b@example.com");
    expect(line).toContain("bk_123");
  });
});
