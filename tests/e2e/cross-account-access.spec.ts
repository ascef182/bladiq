import { randomUUID } from "node:crypto";
import {
  test,
  expect,
  request as playwrightRequest,
  type APIRequestContext,
} from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getRootUrl, getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";
import { totp } from "../helpers/totp";

/**
 * Ninguém acessa a conta de ninguém. Cada pessoa entra de verdade (login pela
 * API do Better Auth, cookie real) e o servidor é medido por HTTP cru, sem a
 * interface esconder nada.
 *
 * Papéis: dono do negócio A, dono do negócio B, cliente 1 e cliente 2 (os dois
 * clientes do negócio A) e superadmin. Cada um tem um dado "sigiloso" próprio
 * (nome de serviço da reserva, nome do cliente) que NÃO pode aparecer para os
 * outros.
 */

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const suffix = randomUUID().slice(0, 6);
const PASSWORD = "e2e-cross-account-password-1";

const orgA = {
  id: randomUUID(),
  slug: `xa-${suffix}`,
  secret: `Cliente Sigiloso A ${suffix}`,
};
const orgB = {
  id: randomUUID(),
  slug: `xb-${suffix}`,
  secret: `Cliente Sigiloso B ${suffix}`,
};

const people = {
  ownerA: {
    id: randomUUID(),
    email: `owner-a-${suffix}@example.com`,
    name: `Dono A ${suffix}`,
  },
  ownerB: {
    id: randomUUID(),
    email: `owner-b-${suffix}@example.com`,
    name: `Dono B ${suffix}`,
  },
  user1: {
    id: randomUUID(),
    email: `user1-${suffix}@example.com`,
    name: `Pessoa Um ${suffix}`,
  },
  user2: {
    id: randomUUID(),
    email: `user2-${suffix}@example.com`,
    name: `Pessoa Dois ${suffix}`,
  },
  admin: {
    id: randomUUID(),
    email: `admin-${suffix}@example.com`,
    name: `Admin ${suffix}`,
  },
  // Superadmin que ainda não ativou o 2FA: o painel não pode entregar dado a ele.
  adminNoMfa: {
    id: randomUUID(),
    email: `admin-sem-2fa-${suffix}@example.com`,
    name: `Admin Sem 2FA ${suffix}`,
  },
};
const service1Name = `Servico Sigiloso U1 ${suffix}`;
const service2Name = `Servico Sigiloso U2 ${suffix}`;

const contexts: APIRequestContext[] = [];
const sessions = {} as Record<keyof typeof people, APIRequestContext>;
let adminTotpSecret = "";
const customerIds = {} as { c1: string; c2: string };
const bookingIds = {} as { b1: string; b2: string };

/** Login real. O limite de tentativas do servidor (5 por minuto) é respeitado: em 429, espera e repete. */
async function signIn(email: string, slug: string): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext();
  contexts.push(ctx);
  const origin = getTenantUrl(slug);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await ctx.post(
      getTenantUrl(slug, "/api/auth/sign-in/email"),
      {
        headers: { origin },
        data: { email, password: PASSWORD },
      },
    );
    if (response.status() === 200) return ctx;
    if (response.status() !== 429)
      throw new Error(
        `login falhou: ${response.status()} ${await response.text()}`,
      );
    const wait = Number(response.headers()["x-retry-after"] ?? 61);
    await new Promise((resolve) => setTimeout(resolve, (wait + 1) * 1000));
  }
  throw new Error("login continuou limitado");
}

/** Ativa o 2FA pela API real (enable + verify-totp) e devolve o segredo para os próximos logins. */
async function enableTwoFactor(
  ctx: APIRequestContext,
  slug: string,
): Promise<string> {
  const origin = getTenantUrl(slug);
  const enable = await ctx.post(
    getTenantUrl(slug, "/api/auth/two-factor/enable"),
    {
      headers: { origin },
      data: { password: PASSWORD },
    },
  );
  expect(enable.status(), await enable.text()).toBe(200);
  const { totpURI } = (await enable.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret");
  if (!secret) throw new Error("segredo do 2FA não veio na resposta");
  const verify = await ctx.post(
    getTenantUrl(slug, "/api/auth/two-factor/verify-totp"),
    {
      headers: { origin },
      data: { code: totp(secret) },
    },
  );
  expect(verify.status(), await verify.text()).toBe(200);
  return secret;
}

/** Login de quem tem 2FA: a senha só abre o desafio; a sessão nasce depois do código. */
async function signInWithTotp(
  email: string,
  slug: string,
  secret: string,
): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext();
  contexts.push(ctx);
  const origin = getTenantUrl(slug);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await ctx.post(
      getTenantUrl(slug, "/api/auth/sign-in/email"),
      {
        headers: { origin },
        data: { email, password: PASSWORD },
      },
    );
    if (response.status() === 429) {
      await new Promise((resolve) => setTimeout(resolve, 62_000));
      continue;
    }
    expect(response.status(), await response.text()).toBe(200);
    const body = (await response.json()) as { twoFactorRedirect?: boolean };
    expect(
      body.twoFactorRedirect,
      "com 2FA ativo a senha sozinha não abre sessão",
    ).toBe(true);
    const verify = await ctx.post(
      getTenantUrl(slug, "/api/auth/two-factor/verify-totp"),
      {
        headers: { origin },
        data: { code: totp(secret) },
      },
    );
    expect(verify.status(), await verify.text()).toBe(200);
    return ctx;
  }
  throw new Error("login com 2FA continuou limitado");
}

/** Página protegida: o dado sigiloso nunca aparece e a resposta é um redirecionamento. */
async function expectDenied(
  ctx: APIRequestContext,
  url: string,
  ...secrets: string[]
) {
  const response = await ctx.get(url, { maxRedirects: 0 });
  const body = await response.text();
  for (const secret of secrets)
    expect(body, `vazou "${secret}" em ${url}`).not.toContain(secret);
  const redirected = response.status() >= 300 && response.status() < 400;
  const streamedRedirect =
    body.includes("NEXT_REDIRECT") || body.includes("__next-page-redirect");
  const blocked =
    response.status() === 401 ||
    response.status() === 403 ||
    response.status() === 404;
  expect(
    redirected || streamedRedirect || blocked,
    `${url} respondeu ${response.status()} sem bloquear`,
  ).toBe(true);
}

test.beforeAll(async () => {
  test.setTimeout(300_000);
  assertSafeToSeed();
  const passwordHash = await hashPassword(PASSWORD);

  for (const org of [orgA, orgB]) {
    await prisma.organization.create({
      data: {
        id: org.id,
        name: `Cross ${org.slug}`,
        slug: org.slug,
        timezone: "America/Sao_Paulo",
      },
    });
  }
  const location = await prisma.location.create({
    data: {
      organizationId: orgA.id,
      name: "Unidade",
      addressLine1: "Rua A, 1",
      postalCode: "01000-000",
      city: "São Paulo",
    },
  });
  const staff = await prisma.staff.create({
    data: {
      organizationId: orgA.id,
      locationId: location.id,
      displayName: "Prof A",
    },
  });
  const [service1, service2] = await Promise.all(
    [service1Name, service2Name].map((name) =>
      prisma.service.create({
        data: {
          organizationId: orgA.id,
          name,
          durationMinutes: 30,
          priceInCents: 4000,
        },
      }),
    ),
  );

  for (const person of Object.values(people)) {
    await prisma.user.create({
      data: {
        id: person.id,
        name: person.name,
        email: person.email,
        emailVerified: true,
        ...(person === people.admin || person === people.adminNoMfa
          ? { role: "superadmin" }
          : {}),
      },
    });
    await prisma.account.create({
      data: {
        id: randomUUID(),
        userId: person.id,
        providerId: "credential",
        accountId: person.id,
        password: passwordHash,
      },
    });
  }
  const grace = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await prisma.member.create({
    data: {
      id: randomUUID(),
      organizationId: orgA.id,
      userId: people.ownerA.id,
      role: "owner",
      mfaGracePeriodEndsAt: grace,
    },
  });
  await prisma.member.create({
    data: {
      id: randomUUID(),
      organizationId: orgB.id,
      userId: people.ownerB.id,
      role: "owner",
      mfaGracePeriodEndsAt: grace,
    },
  });
  // Clientes "soltos" (sem conta) com nome sigiloso, para a lista do painel de cada dono.
  await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      name: orgA.secret,
      email: `a-${suffix}@example.com`,
    },
  });
  await prisma.customer.create({
    data: {
      organizationId: orgB.id,
      name: orgB.secret,
      email: `b-${suffix}@example.com`,
    },
  });

  const c1 = await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      userId: people.user1.id,
      name: people.user1.name,
      email: people.user1.email,
    },
  });
  const c2 = await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      userId: people.user2.id,
      name: people.user2.name,
      email: people.user2.email,
    },
  });
  customerIds.c1 = c1.id;
  customerIds.c2 = c2.id;
  const startAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  // Horários diferentes: o banco proíbe duas reservas do mesmo profissional ao mesmo tempo.
  for (const [index, [customerId, serviceId]] of (
    [
      [c1.id, service1.id],
      [c2.id, service2.id],
    ] as const
  ).entries()) {
    const bookingStart = new Date(startAt.getTime() + index * 60 * 60_000);
    const booking = await prisma.booking.create({
      data: {
        organizationId: orgA.id,
        locationId: location.id,
        staffId: staff.id,
        serviceId,
        customerId,
        startAt: bookingStart,
        endAt: new Date(bookingStart.getTime() + 30 * 60_000),
        status: "CONFIRMED",
        priceInCents: 4000,
        currency: "BRL",
      },
    });
    bookingIds[index === 0 ? "b1" : "b2"] = booking.id;
  }

  sessions.ownerA = await signIn(people.ownerA.email, orgA.slug);
  sessions.ownerB = await signIn(people.ownerB.email, orgB.slug);
  sessions.user1 = await signIn(people.user1.email, orgA.slug);
  sessions.user2 = await signIn(people.user2.email, orgA.slug);
  const adminSetup = await signIn(people.admin.email, orgA.slug);
  adminTotpSecret = await enableTwoFactor(adminSetup, orgA.slug);
  sessions.admin = await signInWithTotp(
    people.admin.email,
    orgA.slug,
    adminTotpSecret,
  );
  sessions.adminNoMfa = await signIn(people.adminNoMfa.email, orgA.slug);
});

test.afterAll(async () => {
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
  const orgIds = [orgA.id, orgB.id];
  const userIds = Object.values(people).map((p) => p.id);
  const extra = await prisma.user.findMany({
    where: { email: { contains: `-${suffix}@example.com` } },
    select: { id: true },
  });
  const allUserIds = [...new Set([...userIds, ...extra.map((u) => u.id)])];
  await prisma.booking.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.customer.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.service.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.staff.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.location.deleteMany({
    where: { organizationId: { in: orgIds } },
  });
  await prisma.member.deleteMany({ where: { organizationId: { in: orgIds } } });
  await prisma.twoFactor.deleteMany({ where: { userId: { in: allUserIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: allUserIds } } });
  await prisma.account.deleteMany({ where: { userId: { in: allUserIds } } });
  await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  await prisma.$disconnect();
});

test.describe.serial("ninguém acessa a conta de ninguém", () => {
  test("controle: cada pessoa vê o que é seu", async () => {
    const own = await sessions.user1.get(
      getTenantUrl(orgA.slug, "/account/bookings"),
    );
    expect(own.status()).toBe(200);
    const ownBody = await own.text();
    expect(ownBody).toContain(service1Name);
    expect(ownBody, "a reserva do próprio cliente precisa aparecer").toContain(
      bookingIds.b1,
    );

    const ownerList = await sessions.ownerA.get(
      getTenantUrl(orgA.slug, "/dashboard/customers"),
    );
    expect(ownerList.status()).toBe(200);
    expect(await ownerList.text()).toContain(orgA.secret);

    const admin = await sessions.admin.get(getRootUrl("/superadmin"));
    expect(admin.status()).toBe(200);
    const adminBody = await admin.text();
    expect(adminBody).toContain(`Cross ${orgA.slug}`);
    for (const section of [
      "Assinaturas",
      "Receita recorrente",
      "Repasse pelo aplicativo",
      "Uso do aplicativo e decisões",
      "Reservas por dia",
      "Novos negócios por semana",
      "Da conta criada à assinatura",
      "Negócios que mais usam",
    ]) {
      expect(adminBody, `painel sem "${section}"`).toContain(section);
    }
    // Os gráficos e rankings só mostram contagens: nada de e-mail nem id do Stripe.
    expect(adminBody).not.toMatch(/acct_[A-Za-z0-9]/);
    // O e-mail do próprio admin aparece no menu dele; o de qualquer outra pessoa não.
    for (const other of [
      people.ownerA,
      people.ownerB,
      people.user1,
      people.user2,
    ]) {
      expect(adminBody).not.toContain(other.email);
    }
  });

  test("cliente 1 não vê dado do cliente 2 em nenhuma tela de conta", async () => {
    // O nome do serviço é do negócio (catálogo público): o dado do cliente 2 é a reserva e o cadastro.
    const secretsOfUser2 = [
      bookingIds.b2,
      customerIds.c2,
      people.user2.email,
      people.user2.name,
    ];
    const pages = [
      "",
      "/bookings",
      "/profile",
      "/messages",
      "/coupons",
      "/waitlist",
    ];
    for (const path of pages) {
      const response = await sessions.user1.get(
        getTenantUrl(orgA.slug, `/account${path}`),
      );
      const body = await response.text();
      for (const secret of secretsOfUser2)
        expect(body, `/account${path} vazou ${secret}`).not.toContain(secret);
    }
    const appBookings = await sessions.user1.get(
      getTenantUrl("app", "/bookings"),
    );
    const appBody = await appBookings.text();
    for (const secret of secretsOfUser2)
      expect(appBody, `app /bookings vazou ${secret}`).not.toContain(secret);
  });

  test("e o cliente 2 também não vê o do cliente 1", async () => {
    const response = await sessions.user2.get(
      getTenantUrl(orgA.slug, "/account/bookings"),
    );
    const body = await response.text();
    expect(body).toContain(bookingIds.b2);
    for (const secret of [
      bookingIds.b1,
      customerIds.c1,
      people.user1.email,
      people.user1.name,
    ]) {
      expect(body, `vazou ${secret}`).not.toContain(secret);
    }
  });

  test("exportação de dados pessoais traz só os dados de quem pediu", async () => {
    const response = await sessions.user1.get(
      getTenantUrl(orgA.slug, "/api/gdpr/export"),
    );
    expect(response.status()).toBe(200);
    const body = await response.text();
    expect(body).toContain(people.user1.email);
    for (const forbidden of [
      people.user2.email,
      people.user2.name,
      service2Name,
      people.ownerA.email,
      orgA.secret,
    ]) {
      expect(body, `export vazou ${forbidden}`).not.toContain(forbidden);
    }
  });

  test("cliente não entra no painel nem usa upload de equipe, em nenhum dos negócios", async () => {
    for (const org of [orgA, orgB]) {
      await expectDenied(
        sessions.user1,
        getTenantUrl(org.slug, "/dashboard/customers"),
        orgA.secret,
        orgB.secret,
      );
      for (const kind of ["service", "cover"]) {
        const upload = await sessions.user1.post(
          getTenantUrl(org.slug, "/api/media/upload"),
          {
            multipart: {
              kind,
              file: {
                name: "x.png",
                mimeType: "image/png",
                buffer: Buffer.from("x"),
              },
            },
          },
        );
        expect(upload.status(), `upload ${kind} em ${org.slug}`).toBe(403);
      }
    }
  });

  test("dono de um negócio não alcança o painel nem o upload do outro", async () => {
    await expectDenied(
      sessions.ownerA,
      getTenantUrl(orgB.slug, "/dashboard/customers"),
      orgB.secret,
    );
    await expectDenied(
      sessions.ownerB,
      getTenantUrl(orgA.slug, "/dashboard/customers"),
      orgA.secret,
    );
    for (const [ctx, org] of [
      [sessions.ownerA, orgB],
      [sessions.ownerB, orgA],
    ] as const) {
      const upload = await ctx.post(
        getTenantUrl(org.slug, "/api/media/upload"),
        {
          multipart: {
            kind: "cover",
            file: {
              name: "x.png",
              mimeType: "image/png",
              buffer: Buffer.from("x"),
            },
          },
        },
      );
      expect(upload.status(), `upload no ${org.slug}`).toBe(403);
    }
  });

  test("dono não vê a conta de cliente de outra pessoa nas telas de cliente", async () => {
    // O dono A não é o cliente 1: a conta de cliente dele é outra e não mostra a reserva do cliente 1.
    const response = await sessions.ownerA.get(
      getTenantUrl(orgA.slug, "/account/bookings"),
    );
    const body = await response.text();
    for (const secret of [
      bookingIds.b1,
      bookingIds.b2,
      customerIds.c1,
      customerIds.c2,
    ])
      expect(body, `vazou ${secret}`).not.toContain(secret);
  });

  test("super admin: só o superadmin entra", async () => {
    const anonymous = await playwrightRequest.newContext();
    contexts.push(anonymous);
    for (const ctx of [
      anonymous,
      sessions.user1,
      sessions.ownerA,
      sessions.ownerB,
    ]) {
      for (const path of [
        "/superadmin",
        "/superadmin/queues",
        "/superadmin/referrals",
      ]) {
        await expectDenied(
          ctx,
          getRootUrl(path),
          `Cross ${orgA.slug}`,
          `Cross ${orgB.slug}`,
        );
        // O painel não confirma que existe: para quem não é super admin é 404.
        const probe = await ctx.get(getRootUrl(path), { maxRedirects: 0 });
        expect(probe.status(), `${path} revelou a rota`).toBe(404);
      }
    }
    const admin = await sessions.admin.get(getRootUrl("/superadmin"));
    expect(admin.status()).toBe(200);
  });

  test("super admin sem 2FA não recebe dado nenhum, nem nas páginas (o aviso do layout não basta)", async () => {
    for (const path of [
      "/superadmin",
      "/superadmin/queues",
      "/superadmin/referrals",
    ]) {
      const response = await sessions.adminNoMfa.get(getRootUrl(path), {
        maxRedirects: 0,
      });
      const body = await response.text();
      for (const secret of [
        `Cross ${orgA.slug}`,
        `Cross ${orgB.slug}`,
        "Receita recorrente",
        "Repasse pelo aplicativo",
        "PLATFORM_FINANCE_VIEWED",
      ]) {
        expect(
          body,
          `${path} entregou "${secret}" a quem não tem 2FA`,
        ).not.toContain(secret);
      }
    }
    const opened = await prisma.auditLog.count({
      where: {
        actorId: people.adminNoMfa.id,
        action: "PLATFORM_FINANCE_VIEWED",
      },
    });
    expect(
      opened,
      "quem não tem 2FA não pode nem gerar acesso ao financeiro",
    ).toBe(0);
  });

  test("abrir o painel financeiro fica na trilha de auditoria, com quem abriu e sem negócio", async () => {
    const before = await prisma.auditLog.count({
      where: { actorId: people.admin.id, action: "PLATFORM_FINANCE_VIEWED" },
    });
    const response = await sessions.admin.get(getRootUrl("/superadmin"));
    expect(response.status()).toBe(200);
    const events = await prisma.auditLog.findMany({
      where: { actorId: people.admin.id, action: "PLATFORM_FINANCE_VIEWED" },
    });
    expect(events.length).toBe(before + 1);
    expect(events[0]).toMatchObject({
      entity: "PlatformDashboard",
      organizationId: null,
    });
  });

  test("o painel do superadmin não mostra e-mail nem nome de cliente final", async () => {
    const response = await sessions.admin.get(getRootUrl("/superadmin"));
    const body = await response.text();
    for (const personal of [
      people.user1.email,
      people.user2.email,
      people.user1.name,
      people.user2.name,
      orgA.secret,
    ]) {
      expect(body, `painel mostrou dado pessoal: ${personal}`).not.toContain(
        personal,
      );
    }
    expect(body).not.toContain("acct_");
  });

  test("ninguém se promove a superadmin por API (cadastro, update-user ou admin do Better Auth)", async () => {
    const origin = getTenantUrl(orgA.slug);
    // 1) update-user com role
    await sessions.user1.post(
      getTenantUrl(orgA.slug, "/api/auth/update-user"),
      {
        headers: { origin },
        data: { name: people.user1.name, role: "superadmin" },
      },
    );
    // 2) rotas administrativas nativas
    for (const path of [
      "/api/auth/admin/set-role",
      "/api/auth/admin/list-users",
      "/api/auth/admin/create-user",
    ]) {
      const response = await sessions.user1.post(
        getTenantUrl(orgA.slug, path),
        {
          headers: { origin },
          data: {
            userId: people.user1.id,
            role: "superadmin",
            email: `x-${suffix}@example.com`,
            password: PASSWORD,
            name: "x",
          },
        },
      );
      expect(
        [400, 401, 403, 404],
        `${path} respondeu ${response.status()}`,
      ).toContain(response.status());
    }
    // 3) cadastro novo pedindo role superadmin
    const fresh = await playwrightRequest.newContext();
    contexts.push(fresh);
    const signUp = await fresh.post(
      getTenantUrl(orgA.slug, "/api/auth/sign-up/email"),
      {
        headers: { origin },
        data: {
          name: "Esperto",
          email: `esperto-${suffix}@example.com`,
          password: PASSWORD,
          role: "superadmin",
        },
      },
    );
    expect([200, 400, 422]).toContain(signUp.status());

    const roles = await prisma.user.findMany({
      where: {
        email: {
          in: [
            people.user1.email,
            `esperto-${suffix}@example.com`,
            `x-${suffix}@example.com`,
          ],
        },
      },
      select: { email: true, role: true },
    });
    for (const user of roles)
      expect(user.role, `${user.email} virou ${user.role}`).not.toBe(
        "superadmin",
      );
    await expectDenied(
      sessions.user1,
      getRootUrl("/superadmin"),
      `Cross ${orgA.slug}`,
    );
  });

  test("foto de perfil de fora é recusada, inclusive pelo endpoint nativo", async () => {
    const origin = getTenantUrl(orgA.slug);
    const endpoint = getTenantUrl(orgA.slug, "/api/auth/update-user");
    // Controle: o endpoint funciona para o que é permitido (senão o teste passaria por engano).
    const rename = await sessions.user2.post(endpoint, {
      headers: { origin },
      data: { name: `Pessoa Dois Nova ${suffix}` },
    });
    expect(rename.status(), await rename.text()).toBe(200);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: people.user2.id } }))
        .name,
    ).toBe(`Pessoa Dois Nova ${suffix}`);

    // Foto de fora, de outra conta Cloudinary e da pasta de outra pessoa: nenhuma entra.
    for (const image of [
      "https://evil.example/avatar.jpg",
      "https://res.cloudinary.com/conta-de-outra-pessoa/image/upload/v1/aparatus/avatars/x/a.jpg",
      `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME ?? "demo"}/image/upload/v1/aparatus/avatars/${people.user1.id}/a.jpg`,
      "javascript:alert(1)",
    ]) {
      await sessions.user2.post(endpoint, {
        headers: { origin },
        data: { image },
      });
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: people.user2.id },
      });
      expect(user.image, `aceitou ${image}`).toBeNull();
    }

    // Foto do Google é aceita (login social).
    const google = "https://lh3.googleusercontent.com/a/abc123";
    const accepted = await sessions.user2.post(endpoint, {
      headers: { origin },
      data: { image: google },
    });
    expect(accepted.status(), await accepted.text()).toBe(200);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: people.user2.id } }))
        .image,
    ).toBe(google);
  });

  test("apagar a própria conta não toca nos dados de outra pessoa", async () => {
    const before = await prisma.customer.findUniqueOrThrow({
      where: { id: customerIds.c2 },
    });
    const bookingsBefore = await prisma.booking.count({
      where: { customerId: customerIds.c2 },
    });

    const erase = await sessions.user1.post(
      getTenantUrl(orgA.slug, "/api/gdpr/erase"),
      {
        headers: { origin: getTenantUrl(orgA.slug) },
        data: { confirm: true },
      },
    );
    expect(erase.status(), await erase.text()).toBe(200);

    const c1 = await prisma.customer.findUniqueOrThrow({
      where: { id: customerIds.c1 },
    });
    expect(c1.userId).toBeNull();
    expect(c1.email ?? "").not.toContain(people.user1.email);

    const c2 = await prisma.customer.findUniqueOrThrow({
      where: { id: customerIds.c2 },
    });
    expect(c2.name).toBe(before.name);
    expect(c2.email).toBe(before.email);
    expect(c2.userId).toBe(people.user2.id);
    expect(
      await prisma.booking.count({ where: { customerId: customerIds.c2 } }),
    ).toBe(bookingsBefore);
    expect(await prisma.user.count({ where: { id: people.user2.id } })).toBe(1);

    // a sessão do cliente 1 morreu junto com a conta
    const after = await sessions.user1.get(
      getTenantUrl(orgA.slug, "/account/bookings"),
      { maxRedirects: 0 },
    );
    expect(await after.text()).not.toContain(bookingIds.b1);
  });
});
