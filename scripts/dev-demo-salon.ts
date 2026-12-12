/**
 * Dev-only: cria (ou recria) um salão de exemplo e um dono de teste no banco
 * LOCAL, para ver a página pública e o painel com dados fictícios.
 *
 * Uso:  pnpm dev:demo-salon
 *
 * Página:  http://barbearia-demo.lvh.me:<porta>
 * Painel:  http://lvh.me:<porta>/sign-in  (login abaixo; só vale neste banco local)
 *
 * Recusa rodar se DATABASE_URL não parecer local.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertSafeToSeed } from "@/tests/e2e/global-setup";

/** Credenciais FICTÍCIAS de desenvolvimento. Nunca use em produção. */
const OWNER_EMAIL = "dono.demo@example.com";
const OWNER_PASSWORD = "Demo-local-2026!";
const SLUG = "barbearia-demo";
const MFA_GRACE_DAYS = 365;

assertSafeToSeed();
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

async function removePrevious() {
  const org = await prisma.organization.findUnique({ where: { slug: SLUG } });
  if (org) {
    const where = { organizationId: org.id };
    await prisma.booking.deleteMany({ where });
    await prisma.staffWorkingHours.deleteMany({ where });
    await prisma.staffService.deleteMany({ where });
    await prisma.service.deleteMany({ where });
    await prisma.staff.deleteMany({ where });
    await prisma.location.deleteMany({ where });
    await prisma.member.deleteMany({ where });
    await prisma.organization.delete({ where: { id: org.id } });
  }
  const user = await prisma.user.findUnique({ where: { email: OWNER_EMAIL } });
  if (user) {
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.account.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
}

async function main() {
  await removePrevious();
  const org = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: "Barbearia Demo",
      slug: SLUG,
      timezone: "America/Sao_Paulo",
      defaultLocale: "pt",
      coverImageUrl: "/banner.png",
    },
  });

  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, name: "Dono Demo", email: OWNER_EMAIL, emailVerified: true } });
  await prisma.account.create({
    data: { id: randomUUID(), userId, providerId: "credential", accountId: userId, password: await hashPassword(OWNER_PASSWORD) },
  });
  await prisma.member.create({
    data: {
      id: randomUUID(),
      organizationId: org.id,
      userId,
      role: "owner",
      mfaGracePeriodEndsAt: new Date(Date.now() + MFA_GRACE_DAYS * 86_400_000),
    },
  });

  const location = await prisma.location.create({
    data: {
      id: randomUUID(),
      organizationId: org.id,
      name: "Unidade Centro",
      addressLine1: "Rua das Flores, 100",
      postalCode: "01310-100",
      city: "São Paulo",
      phone: "(11) 91234-5678",
      description: "Corte e barba com hora marcada, ambiente tranquilo e café na casa.",
    },
  });
  const [corte, barba] = await Promise.all([
    prisma.service.create({ data: { id: randomUUID(), organizationId: org.id, name: "Corte", durationMinutes: 40, priceInCents: 5000 } }),
    prisma.service.create({ data: { id: randomUUID(), organizationId: org.id, name: "Barba", durationMinutes: 30, priceInCents: 3500 } }),
  ]);
  for (const [displayName, jobTitle] of [["João Silva", "Barbeiro"], ["Marina Souza", "Barbeira"]] as const) {
    const staff = await prisma.staff.create({
      data: { id: randomUUID(), organizationId: org.id, locationId: location.id, displayName, jobTitle },
    });
    for (const service of [corte, barba]) {
      await prisma.staffService.create({ data: { organizationId: org.id, staffId: staff.id, serviceId: service.id } });
    }
    await prisma.staffWorkingHours.createMany({
      data: [1, 2, 3, 4, 5, 6].map((weekday) => ({
        organizationId: org.id,
        staffId: staff.id,
        weekday,
        startTime: "09:00",
        endTime: weekday === 6 ? "14:00" : "19:00",
      })),
    });
  }
  console.log(`Salão "${SLUG}" e dono de teste (${OWNER_EMAIL}) criados.`);
}

main().finally(() => prisma.$disconnect());
