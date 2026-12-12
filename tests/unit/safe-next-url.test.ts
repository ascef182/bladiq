import { describe, expect, test } from "vitest";
import { safeNextUrl } from "@/lib/safe-next-url";

describe("destino depois do código de 2 fatores", () => {
  test.each([
    ["/sign-in", "/sign-in"],
    ["https://bladiq.com/onboarding", "https://bladiq.com/onboarding"],
    ["https://salao.bladiq.com/account", "https://salao.bladiq.com/account"],
  ])("aceita %s", (next, expected) => {
    expect(safeNextUrl(next, "bladiq.com")).toBe(expected);
  });

  test.each([
    undefined,
    "//evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "https://evil.com",
    "https://bladiq.com.evil.com",
    "https://evilbladiq.com",
    "https://bladiq.com@evil.com",
    "javascript:alert(1)",
    "evil.com",
  ])("recusa %s", (next) => {
    expect(safeNextUrl(next, "bladiq.com")).toBe("/");
  });

  test("recusa parâmetro repetido (?next=a&next=b chega como lista)", () => {
    expect(safeNextUrl(["/sign-in", "/onboarding"], "bladiq.com")).toBe("/");
  });
});
