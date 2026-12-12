import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

/** Reserva sem conta: com o Turnstile ligado, robô (sem desafio válido) não reserva. */

const mocks = vi.hoisted(() => ({ host: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));

import { prisma } from "@/lib/prisma";
import { createPublicBooking } from "@/app/_actions/create-public-booking";

process.env.NEXT_PUBLIC_ROOT_DOMAIN = "lvh.me";
const org = { id: randomUUID(), slug: `ts-${randomUUID().slice(0, 8)}` };
const input = {
  serviceId: randomUUID(),
  staffId: randomUUID(),
  startAt: new Date(Date.now() + 86_400_000),
  customer: { name: "Robo Teste", email: "robo@example.com" },
};

beforeAll(async () => {
  await prisma.organization.create({ data: { id: org.id, slug: org.slug, name: "TS" } });
  mocks.host = `${org.slug}.lvh.me`;
  process.env.TURNSTILE_SECRET_KEY = "segredo";
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site";
});

afterAll(async () => {
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  vi.unstubAllGlobals();
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

describe("Turnstile na reserva sem conta", () => {
  test("sem token é recusado antes de qualquer reserva", async () => {
    const result = await createPublicBooking(input);
    expect(result?.serverError).toMatch(/robô/);
  });

  test("token que a Cloudflare recusa também é barrado", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: false })));
    const result = await createPublicBooking({ ...input, turnstileToken: "falso" });
    expect(result?.serverError).toMatch(/robô/);
  });
});
