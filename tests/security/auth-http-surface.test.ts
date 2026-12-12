import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { auth } from "@/lib/auth";
import { createTestPrismaClient } from "../helpers/db";

/**
 * Regressão do Strix vuln-0001 (2026-12-08): `trustedOrigins` aceita
 * `*.{root}` e o cookie de sessão é compartilhado entre subdomínios, então
 * um request de `evil.{root}` com a sessão do owner chegava em
 * POST /api/auth/organization/invite-member e criava um convite de owner.
 *
 * O app nunca chama os endpoints de organization/admin do Better Auth pelo
 * navegador: tudo passa por server actions (auth.api.* no servidor), que
 * aplicam os gates do app (MFA, limites de plano, role). Por isso esses
 * endpoints ficam fechados na borda HTTP, qualquer que seja a origem.
 */
const prisma = createTestPrismaClient();
const rootUrl = new URL(process.env.BETTER_AUTH_URL ?? "http://lvh.me:3000");
const rootOrigin = rootUrl.origin;
const evilSubdomainOrigin = `${rootUrl.protocol}//evil.${rootUrl.host}`;

let organizationId = "";
let ownerEmail = "";
let sessionCookie = "";

async function signUpAndGetCookie(email: string): Promise<string> {
  const { POST } = await import("@/app/api/auth/[...all]/route");
  const response = await POST(
    new Request(`${rootOrigin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: rootOrigin,
        "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({
        email,
        password: `Pw-${randomUUID()}`,
        name: "Owner Surface",
      }),
    }),
  );
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function callAuthRoute(
  method: "GET" | "POST",
  path: string,
  origin: string,
  body?: unknown,
) {
  const route = await import("@/app/api/auth/[...all]/route");
  const handler = method === "GET" ? route.GET : route.POST;
  return handler(
    new Request(`${rootOrigin}/api/auth${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        origin,
        cookie: sessionCookie,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

beforeAll(async () => {
  ownerEmail = `owner-surface-${randomUUID()}@example.test`;
  sessionCookie = await signUpAndGetCookie(ownerEmail);
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: ownerEmail },
  });
  organizationId = randomUUID();
  await prisma.organization.create({
    data: {
      id: organizationId,
      name: "Surface Org",
      slug: `surface-${organizationId.slice(0, 8)}`,
    },
  });
  await prisma.member.create({
    data: { id: randomUUID(), organizationId, userId: user.id, role: "owner" },
  });
});

afterAll(async () => {
  await prisma.invitation.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { id: organizationId } });
  await prisma.user.deleteMany({ where: { email: ownerEmail } });
  await prisma.$disconnect();
});

describe("superfície HTTP do Better Auth (Strix vuln-0001)", () => {
  const inviteBody = () => ({
    organizationId,
    email: `attacker-${randomUUID()}@evil.test`,
    role: "owner",
  });

  test("invite-member vindo de um subdomínio qualquer do root é recusado e não cria convite", async () => {
    const response = await callAuthRoute(
      "POST",
      "/organization/invite-member",
      evilSubdomainOrigin,
      inviteBody(),
    );

    expect(response.status).toBe(404);
    expect(await prisma.invitation.count({ where: { organizationId } })).toBe(
      0,
    );
  });

  test("invite-member pela origem raiz também é recusado: só server actions convidam", async () => {
    const response = await callAuthRoute(
      "POST",
      "/organization/invite-member",
      rootOrigin,
      inviteBody(),
    );

    expect(response.status).toBe(404);
    expect(await prisma.invitation.count({ where: { organizationId } })).toBe(
      0,
    );
  });

  test.each([
    ["POST", "/organization/update-member-role"],
    ["POST", "/organization/remove-member"],
    ["POST", "/organization/accept-invitation"],
    ["GET", "/organization/get-full-organization"],
    ["GET", "/admin/list-users"],
    ["POST", "/admin/impersonate-user"],
  ] as const)("%s %s fica fechado na borda HTTP", async (method, path) => {
    const response = await callAuthRoute(
      method,
      path,
      rootOrigin,
      method === "POST" ? {} : undefined,
    );

    expect(response.status).toBe(404);
  });

  test("auth.api.createInvitation no servidor (caminho das server actions) continua funcionando", async () => {
    const headers = new Headers({ cookie: sessionCookie });
    const invitation = await auth.api.createInvitation({
      headers,
      body: {
        organizationId,
        email: `legit-${randomUUID()}@example.test`,
        role: "manager",
      },
    });

    expect(invitation?.organizationId).toBe(organizationId);
  });

  test("get-session continua aberto pela borda HTTP", async () => {
    const response = await callAuthRoute("GET", "/get-session", rootOrigin);

    expect(response.status).toBe(200);
  });
});
