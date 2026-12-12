import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";

export interface ServiceImageInput {
  url: string;
  publicId?: string;
}

type ServiceFields = Omit<
  Prisma.ServiceUncheckedCreateInput,
  "organizationId" | "images" | "imageUrl" | "currency"
>;

export function createServiceRecord(input: {
  organizationId: string;
  currency: string;
  data: ServiceFields;
  images: ServiceImageInput[];
}) {
  const { organizationId, currency, data, images } = input;
  return db.service.create({
    data: {
      ...data,
      organizationId,
      currency,
      imageUrl: images[0]?.url,
      images: {
        // Sem organizationId aqui: a relação composta (serviceId +
        // organizationId) é preenchida pelo Prisma a partir do serviço pai, e
        // ele recusa o campo explícito em escrita aninhada.
        create: images.map((image, sortOrder) => ({ ...image, sortOrder })),
      },
    },
  });
}

export function updateServiceRecord(input: {
  id: string;
  data: Prisma.ServiceUncheckedUpdateInput;
  images?: ServiceImageInput[];
}) {
  const { id, data, images } = input;
  return db.service.update({
    where: { id },
    data: {
      ...data,
      ...(images && {
        imageUrl: images[0]?.url ?? null,
        images: {
          deleteMany: {},
          create: images.map((image, sortOrder) => ({ ...image, sortOrder })),
        },
      }),
    },
  });
}
