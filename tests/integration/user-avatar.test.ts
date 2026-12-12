import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAllowedUserImage } from "@/lib/user-image-policy";
import {
  avatarFolderFor,
  avatarPublicIdFromUrl,
  eraseUserAvatar,
  setUserAvatar,
} from "@/lib/services/avatar-service";

/**
 * Troca de foto de perfil: só aceita imagem do NOSSO Cloudinary e dentro da
 * pasta da própria pessoa, para ninguém apontar o avatar para um endereço
 * externo nem para a pasta de outro usuário.
 */

const userId = randomUUID();
const otherId = randomUUID();
const cloud = "demo-cloud";

const goodUrl = `https://res.cloudinary.com/${cloud}/image/upload/v1/aparatus/avatars/${userId}/abc.jpg`;
const goodId = `aparatus/avatars/${userId}/abc`;

beforeAll(async () => {
  vi.stubEnv("CLOUDINARY_CLOUD_NAME", cloud);
  await prisma.user.createMany({
    data: [
      { id: userId, name: "Ana", email: `ana-${userId}@example.com` },
      { id: otherId, name: "Bia", email: `bia-${otherId}@example.com` },
    ],
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
  await prisma.$disconnect();
});

describe("avatarFolderFor", () => {
  test("a pasta é por pessoa", () => {
    expect(avatarFolderFor(userId)).toBe(`aparatus/avatars/${userId}`);
  });
});

describe("setUserAvatar", () => {
  test("grava a foto enviada pela própria pessoa", async () => {
    await setUserAvatar(userId, { url: goodUrl, publicId: goodId });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.image).toBe(goodUrl);
  });

  test("recusa endereço fora do Cloudinary configurado", async () => {
    await expect(
      setUserAvatar(userId, {
        url: "https://evil.example/avatar.jpg",
        publicId: goodId,
      }),
    ).rejects.toThrow();
  });

  test("recusa foto que está na pasta de outra pessoa", async () => {
    await expect(
      setUserAvatar(userId, {
        url: `https://res.cloudinary.com/${cloud}/image/upload/v1/aparatus/avatars/${otherId}/x.jpg`,
        publicId: `aparatus/avatars/${otherId}/x`,
      }),
    ).rejects.toThrow();
    const other = await prisma.user.findUniqueOrThrow({
      where: { id: otherId },
    });
    expect(other.image).toBeNull();
  });

  test("recusa publicId fora da pasta de avatares", async () => {
    await expect(
      setUserAvatar(userId, {
        url: `https://res.cloudinary.com/${cloud}/image/upload/v1/aparatus/x/services/s.jpg`,
        publicId: "aparatus/x/services/s",
      }),
    ).rejects.toThrow();
  });
});

describe("avatarPublicIdFromUrl", () => {
  test("devolve o publicId da foto da própria pessoa", () => {
    expect(avatarPublicIdFromUrl(userId, goodUrl)).toBe(goodId);
  });

  test("ignora foto do Google, de outra pessoa ou de fora", () => {
    expect(
      avatarPublicIdFromUrl(userId, "https://lh3.googleusercontent.com/a/abc"),
    ).toBeNull();
    expect(
      avatarPublicIdFromUrl(
        userId,
        `https://res.cloudinary.com/${cloud}/image/upload/v1/aparatus/avatars/${otherId}/x.jpg`,
      ),
    ).toBeNull();
    expect(avatarPublicIdFromUrl(userId, null)).toBeNull();
  });
});

describe("isAllowedUserImage", () => {
  test("aceita vazio, foto do Google e foto do nosso Cloudinary", () => {
    expect(isAllowedUserImage(null)).toBe(true);
    expect(isAllowedUserImage("https://lh3.googleusercontent.com/a/abc")).toBe(
      true,
    );
    expect(isAllowedUserImage(goodUrl, userId)).toBe(true);
  });

  test("recusa host de fora, outra conta Cloudinary e pasta de outra pessoa", () => {
    expect(isAllowedUserImage("https://evil.example/a.jpg")).toBe(false);
    expect(isAllowedUserImage("http://lh3.googleusercontent.com/a")).toBe(
      false,
    );
    expect(
      isAllowedUserImage(
        "https://res.cloudinary.com/outra-conta/image/upload/v1/aparatus/avatars/x/a.jpg",
      ),
    ).toBe(false);
    expect(
      isAllowedUserImage(
        `https://res.cloudinary.com/${cloud}/image/upload/v1/aparatus/avatars/${otherId}/a.jpg`,
        userId,
      ),
    ).toBe(false);
    expect(
      isAllowedUserImage(
        `https://res.cloudinary.com/${cloud}/image/upload/v1/aparatus/x/bookings/a.jpg`,
      ),
    ).toBe(false);
  });
});

describe("databaseHooks do Better Auth (caminho nativo de gravação)", () => {
  test("recusa gravar imagem de fora, mesmo por updateUser do Better Auth", async () => {
    const context = await auth.$context;
    await context.internalAdapter.updateUser(otherId, {
      name: "Bia 2",
      image: "https://evil.example/avatar.jpg",
    });
    const other = await prisma.user.findUniqueOrThrow({
      where: { id: otherId },
    });
    expect(other.image).toBeNull();
    expect(other.name).toBe("Bia 2");
  });

  test("aceita foto do Google", async () => {
    const context = await auth.$context;
    await context.internalAdapter.updateUser(otherId, {
      image: "https://lh3.googleusercontent.com/a/abc",
    });
    const other = await prisma.user.findUniqueOrThrow({
      where: { id: otherId },
    });
    expect(other.image).toBe("https://lh3.googleusercontent.com/a/abc");
  });
});

describe("eraseUserAvatar (LGPD)", () => {
  test("apaga a pasta da pessoa no Cloudinary e limpa User.image", async () => {
    await setUserAvatar(userId, { url: goodUrl, publicId: goodId });
    const destroyFolder = vi.fn().mockResolvedValue(undefined);
    await eraseUserAvatar(userId, { destroyFolder });
    expect(destroyFolder).toHaveBeenCalledWith(`aparatus/avatars/${userId}/`);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.image).toBeNull();
  });

  test("se o Cloudinary falhar, aborta e mantém a foto para tentar de novo", async () => {
    await setUserAvatar(userId, { url: goodUrl, publicId: goodId });
    const destroyFolder = vi.fn().mockRejectedValue(new Error("falhou"));
    await expect(eraseUserAvatar(userId, { destroyFolder })).rejects.toThrow();
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.image).toBe(goodUrl);
  });
});
