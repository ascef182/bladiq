import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { isInviteAllowed } from "@/lib/invite-rate-limit";

describe("limite de convites de equipe", () => {
  test("o mesmo endereço recebe no máximo 3 convites por negócio", async () => {
    const organizationId = randomUUID();
    const email = `alvo-${randomUUID()}@example.com`;

    for (let i = 0; i < 3; i++) {
      expect(await isInviteAllowed(organizationId, email)).toBe(true);
    }

    expect(await isInviteAllowed(organizationId, email)).toBe(false);
    // Variar maiúsculas não contorna o limite.
    expect(await isInviteAllowed(organizationId, email.toUpperCase())).toBe(false);
  });

  test("um negócio envia no máximo 20 convites por hora, mesmo para endereços diferentes", async () => {
    const organizationId = randomUUID();

    for (let i = 0; i < 20; i++) {
      expect(await isInviteAllowed(organizationId, `p${i}@example.com`)).toBe(true);
    }

    expect(await isInviteAllowed(organizationId, "p21@example.com")).toBe(false);
    expect(await isInviteAllowed(randomUUID(), "p21@example.com")).toBe(true);
  });
});
