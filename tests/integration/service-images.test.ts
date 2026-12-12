import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { db } from "@/lib/db";
import { prisma } from "@/lib/prisma";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import {
  createServiceRecord,
  updateServiceRecord,
} from "@/lib/services/service-record-service";

/**
 * Regressão do "erro de servidor" ao criar serviço com foto: o Prisma recusava
 * `organizationId` dentro de `images.create` (a relação composta já o preenche
 * a partir do serviço). Aqui o serviço é gravado de verdade, com imagens, e
 * lido de volta pela mesma conexão com RLS que o app usa.
 */

const org = { id: randomUUID(), slug: `svc-img-${randomUUID().slice(0, 8)}` };
const otherOrg = {
  id: randomUUID(),
  slug: `svc-img-o-${randomUUID().slice(0, 8)}`,
};

const photo = (name: string) => ({
  url: `https://res.cloudinary.com/demo/image/upload/v1/aparatus/${org.id}/services/${name}.jpg`,
  publicId: `aparatus/${org.id}/services/${name}`,
});

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: org.id, name: "Org Serviços", slug: org.slug },
      { id: otherOrg.id, name: "Outra Org", slug: otherOrg.slug },
    ],
  });
});

afterAll(async () => {
  await runWithPlatformScope(async () => {
    await db.serviceImage.deleteMany({
      where: { organizationId: { in: [org.id, otherOrg.id] } },
    });
    await db.service.deleteMany({
      where: { organizationId: { in: [org.id, otherOrg.id] } },
    });
  });
  await prisma.organization.deleteMany({
    where: { id: { in: [org.id, otherOrg.id] } },
  });
  await prisma.$disconnect();
});

describe("createServiceRecord", () => {
  test("grava o serviço com depósito e a foto, e a capa vira a primeira imagem", async () => {
    const service = await runWithTenant(org.id, () =>
      createServiceRecord({
        organizationId: org.id,
        currency: "BRL",
        data: {
          name: "Corte de Cabelo",
          durationMinutes: 60,
          priceInCents: 15000,
          paymentMode: "DEPOSIT",
          depositPercent: 20,
        },
        images: [photo("a"), photo("b")],
      }),
    );

    const saved = await runWithTenant(org.id, () =>
      db.service.findUniqueOrThrow({
        where: { id: service.id },
        include: { images: { orderBy: { sortOrder: "asc" } } },
      }),
    );
    expect(saved.organizationId).toBe(org.id);
    expect(saved.paymentMode).toBe("DEPOSIT");
    expect(saved.depositPercent).toBe(20);
    expect(saved.imageUrl).toBe(photo("a").url);
    expect(saved.images.map((i) => i.sortOrder)).toEqual([0, 1]);
    expect(saved.images.every((i) => i.organizationId === org.id)).toBe(true);
  });

  test("sem fotos também grava (imageUrl fica vazio)", async () => {
    const service = await runWithTenant(org.id, () =>
      createServiceRecord({
        organizationId: org.id,
        currency: "BRL",
        data: { name: "Barba", durationMinutes: 30, priceInCents: 4000 },
        images: [],
      }),
    );
    expect(service.imageUrl).toBeNull();
  });
});

describe("updateServiceRecord", () => {
  test("troca as fotos por uma nova lista, na ordem recebida", async () => {
    const created = await runWithTenant(org.id, () =>
      createServiceRecord({
        organizationId: org.id,
        currency: "BRL",
        data: { name: "Sobrancelha", durationMinutes: 20, priceInCents: 3000 },
        images: [photo("c")],
      }),
    );

    await runWithTenant(org.id, () =>
      updateServiceRecord({
        id: created.id,
        data: { name: "Sobrancelha design" },
        images: [photo("d"), photo("e")],
      }),
    );

    const saved = await runWithTenant(org.id, () =>
      db.service.findUniqueOrThrow({
        where: { id: created.id },
        include: { images: { orderBy: { sortOrder: "asc" } } },
      }),
    );
    expect(saved.name).toBe("Sobrancelha design");
    expect(saved.imageUrl).toBe(photo("d").url);
    expect(saved.images.map((i) => i.publicId)).toEqual([
      photo("d").publicId,
      photo("e").publicId,
    ]);
  });

  test("sem `images` no input as fotos existentes não são tocadas", async () => {
    const created = await runWithTenant(org.id, () =>
      createServiceRecord({
        organizationId: org.id,
        currency: "BRL",
        data: { name: "Hidratação", durationMinutes: 40, priceInCents: 8000 },
        images: [photo("f")],
      }),
    );

    await runWithTenant(org.id, () =>
      updateServiceRecord({ id: created.id, data: { isActive: false } }),
    );

    const saved = await runWithTenant(org.id, () =>
      db.service.findUniqueOrThrow({
        where: { id: created.id },
        include: { images: true },
      }),
    );
    expect(saved.isActive).toBe(false);
    expect(saved.images).toHaveLength(1);
  });

  test("array vazio remove todas as fotos e limpa a capa", async () => {
    const created = await runWithTenant(org.id, () =>
      createServiceRecord({
        organizationId: org.id,
        currency: "BRL",
        data: { name: "Escova", durationMinutes: 45, priceInCents: 7000 },
        images: [photo("g")],
      }),
    );

    await runWithTenant(org.id, () =>
      updateServiceRecord({ id: created.id, data: {}, images: [] }),
    );

    const saved = await runWithTenant(org.id, () =>
      db.service.findUniqueOrThrow({
        where: { id: created.id },
        include: { images: true },
      }),
    );
    expect(saved.imageUrl).toBeNull();
    expect(saved.images).toHaveLength(0);
  });

  test("não enxerga nem altera serviço de outro negócio (RLS)", async () => {
    const foreign = await runWithTenant(otherOrg.id, () =>
      createServiceRecord({
        organizationId: otherOrg.id,
        currency: "BRL",
        data: { name: "Alheio", durationMinutes: 30, priceInCents: 1000 },
        images: [],
      }),
    );

    await expect(
      runWithTenant(org.id, () =>
        updateServiceRecord({ id: foreign.id, data: { name: "Invadido" } }),
      ),
    ).rejects.toThrow();

    const intact = await runWithTenant(otherOrg.id, () =>
      db.service.findUniqueOrThrow({ where: { id: foreign.id } }),
    );
    expect(intact.name).toBe("Alheio");
  });
});
