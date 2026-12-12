import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";

/**
 * Member (equipe) e Customer (cliente) são vínculos independentes da mesma
 * identidade. Ter um não concede nem retira nada do outro:
 *  - a experiência de cliente age só sobre o Customer da pessoa;
 *  - a autorização administrativa vem só do Member e do papel dele;
 *  - ser cliente do próprio negócio não eleva o papel na equipe.
 */

const mocks = vi.hoisted(() => ({ host: "", sessionUserId: "" }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: mocks.host }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () =>
        mocks.sessionUserId
          ? {
              user: {
                id: mocks.sessionUserId,
                name: "Pessoa",
                email: `${mocks.sessionUserId}@example.com`,
                emailVerified: true,
                twoFactorEnabled: true,
                role: "user",
              },
              session: { id: "s" },
            }
          : null,
    },
  },
}));

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { billingActionClient, customerActionClient, tenantActionClient } from "@/lib/safe-action";

const suffix = randomUUID().slice(0, 8);
const orgA = { id: randomUUID(), slug: `sna-${suffix}` };
const orgB = { id: randomUUID(), slug: `snb-${suffix}` };
const ROLES = ["owner", "manager", "professional", "reception"] as const;
const team = Object.fromEntries(ROLES.map((role) => [role, randomUUID()])) as Record<(typeof ROLES)[number], string>;
const plainCustomer = randomUUID();
const allUsers = [...Object.values(team), plainCustomer];

const customerProbe = customerActionClient
  .inputSchema(z.object({}))
  .action(async ({ ctx }) => ({ orgId: ctx.organization.id, customerUserId: ctx.customer.userId, customerId: ctx.customer.id }));
const staffProbe = tenantActionClient.inputSchema(z.object({})).action(async ({ ctx }) => ({ role: ctx.membership.role }));
const billingProbe = billingActionClient.inputSchema(z.object({})).action(async () => ({ ok: true }));

function as(userId: string, org: { slug: string }) {
  mocks.sessionUserId = userId;
  mocks.host = `${org.slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
}

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { ...orgA, name: "Negócio A" },
      { ...orgB, name: "Negócio B" },
    ],
  });
  await prisma.user.createMany({
    data: allUsers.map((id) => ({ id, name: "Pessoa", email: `${id}@example.com`, emailVerified: true })),
  });
  await runWithPlatformScope(() =>
    db.member.createMany({
      data: ROLES.map((role) => ({ id: randomUUID(), organizationId: orgA.id, userId: team[role], role })),
    }),
  );
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.customer.deleteMany({ where: { organizationId: { in: [orgA.id, orgB.id] } } });
    await db.member.deleteMany({ where: { organizationId: orgA.id } });
  });
  await prisma.user.deleteMany({ where: { id: { in: allUsers } } });
  await prisma.organization.deleteMany({ where: { id: { in: [orgA.id, orgB.id] } } });
  await prisma.$disconnect();
});

async function customerRowsOf(userId: string, orgId: string) {
  return runWithPlatformScope(() => db.customer.findMany({ where: { userId, organizationId: orgId } }));
}

async function membershipOf(userId: string) {
  return runWithPlatformScope(() => db.member.findFirst({ where: { userId, organizationId: orgA.id } }));
}

describe("equipe também pode ser cliente, inclusive do próprio negócio", () => {
  test.each(ROLES)("%s reserva como cliente e ganha um Customer próprio", async (role) => {
    as(team[role], orgA);
    const result = await customerProbe({});
    expect(result.serverError).toBeUndefined();
    expect(result.data).toMatchObject({ orgId: orgA.id, customerUserId: team[role] });
    const rows = await customerRowsOf(team[role], orgA.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(result.data!.customerId);
  });

  test("agir como cliente não muda o papel nem cria outro vínculo de equipe", async () => {
    for (const role of ROLES) {
      as(team[role], orgA);
      await customerProbe({});
      expect((await membershipOf(team[role]))?.role).toBe(role);
    }
  });

  test("repetir a ação reaproveita o mesmo Customer (sem duplicar)", async () => {
    as(team.manager, orgA);
    const first = await customerProbe({});
    const second = await customerProbe({});
    expect(second.data!.customerId).toBe(first.data!.customerId);
    expect(await customerRowsOf(team.manager, orgA.id)).toHaveLength(1);
  });

  test("em outro negócio é cliente comum, sem nenhum poder de equipe", async () => {
    as(team.owner, orgB);
    const asCustomer = await customerProbe({});
    expect(asCustomer.data).toMatchObject({ orgId: orgB.id, customerUserId: team.owner });
    const asStaff = await staffProbe({});
    expect(asStaff.data).toBeUndefined();
    expect(asStaff.serverError).toBeDefined();
  });
});

describe("a autorização administrativa depende só do Member", () => {
  test("cliente comum (sem Member) não passa pela porta da equipe", async () => {
    as(plainCustomer, orgA);
    await customerProbe({});
    const result = await staffProbe({});
    expect(result.data).toBeUndefined();
    expect(result.serverError).toBeDefined();
  });

  test("profissional que também é cliente continua sem permissão de cobrança", async () => {
    as(team.professional, orgA);
    await customerProbe({});
    const result = await billingProbe({});
    expect(result.data).toBeUndefined();
    expect(result.serverError).toBeDefined();
  });

  test("dono que também é cliente mantém a permissão de cobrança", async () => {
    as(team.owner, orgA);
    await customerProbe({});
    const result = await billingProbe({});
    expect(result.serverError).toBeUndefined();
    expect(result.data).toEqual({ ok: true });
  });

  test("o papel exposto à equipe é o do Member, não o de cliente", async () => {
    as(team.reception, orgA);
    await customerProbe({});
    const result = await staffProbe({});
    expect(result.data).toEqual({ role: "reception" });
  });
});
