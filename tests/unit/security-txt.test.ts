import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

describe("security.txt (RFC 9116)", () => {
  test("tem contato e validade futura", () => {
    const body = readFileSync("public/.well-known/security.txt", "utf8");
    const expires = /^Expires: (.+)$/m.exec(body)?.[1];

    expect(body).toMatch(/^Contact: mailto:\S+@bladiq\.com$/m);
    expect(expires && new Date(expires).getTime()).toBeGreaterThan(Date.now());
  });
});
