import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * POST /api/media/avatar — roda a rota real. Só sessão, rate limit, serviço de
 * avatar, destroy do Cloudinary e o fetch ao Cloudinary são simulados.
 */

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; image: string | null } },
  allowed: true,
  fetchCalls: [] as { url: string; body: FormData }[],
  cloudinaryOk: true,
  savedFor: [] as { userId: string; url: string; publicId: string }[],
  saveFails: false,
  destroyed: [] as string[][],
  destroyFails: false,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => state.session } },
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: state.allowed, remaining: 0 }),
}));
vi.mock("@/lib/logger", () => ({
  logger: () => ({ error: () => {}, warn: () => {}, info: () => {} }),
}));
vi.mock("@/lib/cloudinary", () => ({
  destroyCloudinaryImages: async (ids: string[]) => {
    if (state.destroyFails) throw new Error("cloudinary fora do ar");
    state.destroyed.push(ids);
  },
}));
vi.mock("@/lib/services/avatar-service", async () => {
  const real = await vi.importActual<
    typeof import("@/lib/services/avatar-service")
  >("@/lib/services/avatar-service");
  return {
    ...real,
    setUserAvatar: async (
      userId: string,
      image: { url: string; publicId: string },
    ) => {
      if (state.saveFails) throw new Error("imagem inválida");
      state.savedFor.push({ userId, ...image });
    },
  };
});

import { POST } from "@/app/api/media/avatar/route";
import { getRootDomain } from "@/lib/tenant-host";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const GOOD_ORIGIN = `http://app.${getRootDomain()}`;

function form(file: File | null, extra: Record<string, string> = {}) {
  const body = new FormData();
  if (file) body.set("file", file);
  for (const [key, value] of Object.entries(extra)) body.set(key, value);
  return body;
}
const png = () => new File([PNG], "a.png", { type: "image/png" });

function request(
  body: BodyInit,
  headers: Record<string, string> = { origin: GOOD_ORIGIN },
) {
  return new Request("http://app.localhost/api/media/avatar", {
    method: "POST",
    body,
    headers,
    // @ts-expect-error duplex é exigido por undici para corpo em stream
    duplex: "half",
  });
}

beforeEach(() => {
  state.session = { user: { id: "user-1", image: null } };
  state.allowed = true;
  state.fetchCalls = [];
  state.cloudinaryOk = true;
  state.savedFor = [];
  state.saveFails = false;
  state.destroyed = [];
  state.destroyFails = false;
  process.env.CLOUDINARY_CLOUD_NAME = "demo";
  process.env.CLOUDINARY_API_KEY = "k";
  process.env.CLOUDINARY_API_SECRET = "s";
  vi.stubGlobal("fetch", async (url: string, init: { body: FormData }) => {
    state.fetchCalls.push({ url, body: init.body });
    if (!state.cloudinaryOk) return new Response("{}", { status: 500 });
    return new Response(
      JSON.stringify({
        secure_url:
          "https://res.cloudinary.com/demo/image/upload/v1/aparatus/avatars/user-1/new.png",
        public_id: "aparatus/avatars/user-1/new",
      }),
      { status: 200 },
    );
  });
});

describe("POST /api/media/avatar", () => {
  test("403 sem Origin ou com Origin de outro site, sem tocar no Cloudinary", async () => {
    for (const headers of [{}, { origin: "https://evil.example" }] as Record<
      string,
      string
    >[]) {
      const response = await POST(request(form(png()), headers));
      expect(response.status).toBe(403);
    }
    expect(state.fetchCalls).toHaveLength(0);
  });

  test("401 sem sessão", async () => {
    state.session = null;
    const response = await POST(request(form(png())));
    expect(response.status).toBe(401);
    expect(state.fetchCalls).toHaveLength(0);
  });

  test("429 quando o limite por usuário estoura, antes de gastar o Cloudinary", async () => {
    state.allowed = false;
    const response = await POST(request(form(png())));
    expect(response.status).toBe(429);
    expect(state.fetchCalls).toHaveLength(0);
  });

  test("400 quando o conteúdo não é imagem, mesmo com tipo declarado de imagem", async () => {
    const fake = new File([new Uint8Array(16).fill(0x41)], "a.png", {
      type: "image/png",
    });
    const response = await POST(request(form(fake)));
    expect(response.status).toBe(400);
    expect(state.fetchCalls).toHaveLength(0);
  });

  test("400 para tipo não permitido e para corpo sem arquivo", async () => {
    const gif = new File([PNG], "a.gif", { type: "image/gif" });
    expect((await POST(request(form(gif)))).status).toBe(400);
    expect((await POST(request(form(null)))).status).toBe(400);
    expect(state.fetchCalls).toHaveLength(0);
  });

  test("413 quando o Content-Length declarado passa do limite", async () => {
    const response = await POST(
      request(form(png()), {
        origin: GOOD_ORIGIN,
        "content-length": String(6 * 1024 * 1024),
      }),
    );
    expect(response.status).toBe(413);
    expect(state.fetchCalls).toHaveLength(0);
  });

  test("200: envia para a pasta da sessão e grava; userId do formulário é ignorado", async () => {
    const response = await POST(
      request(form(png(), { userId: "user-2", folder: "aparatus/outra" })),
    );
    expect(response.status).toBe(200);
    expect(state.fetchCalls).toHaveLength(1);
    expect(state.fetchCalls[0].body.get("folder")).toBe(
      "aparatus/avatars/user-1",
    );
    expect(state.savedFor).toEqual([
      {
        userId: "user-1",
        url: "https://res.cloudinary.com/demo/image/upload/v1/aparatus/avatars/user-1/new.png",
        publicId: "aparatus/avatars/user-1/new",
      },
    ]);
  });

  test("apaga a foto anterior da pasta da pessoa, mas nunca a do Google", async () => {
    state.session = {
      user: {
        id: "user-1",
        image:
          "https://res.cloudinary.com/demo/image/upload/v1/aparatus/avatars/user-1/old.png",
      },
    };
    await POST(request(form(png())));
    expect(state.destroyed).toEqual([["aparatus/avatars/user-1/old"]]);

    state.destroyed = [];
    state.session = {
      user: { id: "user-1", image: "https://lh3.googleusercontent.com/a/x" },
    };
    await POST(request(form(png())));
    expect(state.destroyed).toEqual([]);
  });

  test("falha ao apagar a foto anterior não derruba a troca", async () => {
    state.destroyFails = true;
    state.session = {
      user: {
        id: "user-1",
        image:
          "https://res.cloudinary.com/demo/image/upload/v1/aparatus/avatars/user-1/old.png",
      },
    };
    const response = await POST(request(form(png())));
    expect(response.status).toBe(200);
  });

  test("502 quando o Cloudinary recusa, sem gravar nada", async () => {
    state.cloudinaryOk = false;
    const response = await POST(request(form(png())));
    expect(response.status).toBe(502);
    expect(state.savedFor).toHaveLength(0);
  });

  test("502 sem vazar detalhe quando a resposta do provedor é rejeitada", async () => {
    state.saveFails = true;
    const response = await POST(request(form(png())));
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).not.toContain("imagem inválida");
  });
});
