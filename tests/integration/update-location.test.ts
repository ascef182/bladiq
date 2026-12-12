import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { db } from "@/lib/db";
import { updateLocation } from "@/lib/services/location-service";

const mine = randomUUID();
const other = randomUUID();
let myLocation = "";
let otherLocation = "";

const input = {
  addressLine1: "Rua Nova, 200",
  postalCode: "01310-100",
  city: "São Paulo",
  phone: "11 90000-0000",
  description: "Corte e barba.",
};

beforeAll(async () => {
  for (const id of [mine, other]) {
    await prisma.organization.create({ data: { id, name: "Loc", slug: `loc-${id.slice(0, 8)}` } });
  }
  const base = { name: "Filial", addressLine1: "Rua Velha, 1", postalCode: "00000-000", city: "Santos" };
  const create = (organizationId: string) =>
    runWithTenant(organizationId, () => db.location.create({ data: { ...base, organizationId } }));
  myLocation = (await create(mine)).id;
  otherLocation = (await create(other)).id;
});

const read = (organizationId: string, id: string) =>
  runWithTenant(organizationId, () => db.location.findUniqueOrThrow({ where: { id } }));

afterAll(async () => {
  for (const id of [mine, other]) await runWithTenant(id, () => db.location.deleteMany({}));
  await prisma.organization.deleteMany({ where: { id: { in: [mine, other] } } });
  await prisma.$disconnect();
});

describe("dono edita os dados que aparecem na página", () => {
  test("salva endereço, telefone e descrição; campo apagado fica vazio", async () => {
    await runWithTenant(mine, () => updateLocation(myLocation, input));
    expect(await read(mine, myLocation)).toMatchObject(input);

    await runWithTenant(mine, () => updateLocation(myLocation, { ...input, phone: null, description: null }));
    expect(await read(mine, myLocation)).toMatchObject({
      phone: null,
      description: null,
    });
  });

  test("não altera o local de outro negócio", async () => {
    await expect(runWithTenant(mine, () => updateLocation(otherLocation, input))).rejects.toThrow();
    expect((await read(other, otherLocation)).addressLine1).toBe("Rua Velha, 1");
  });
});
