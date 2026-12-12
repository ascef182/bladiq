import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * BLQ-SEC-004/007/008 — endurecimento de POST /api/media/upload.
 * Roda a rota real; só host, rate limit, organização, banco, sessão e o
 * fetch ao Cloudinary são simulados.
 */

const state = vi.hoisted(() => ({
  org: null as null | Record<string, unknown>,
  allowed: true,
  attachments: 0,
  created: 0,
  fetchCalls: 0,
  rateCalls: 0,
  tokenOk: true,
  grantOk: true,
  grantCalls: [] as string[],
  usedGrants: new Set<string>(),
  releasedGrants: [] as string[],
  createFails: false,
  fetchMode: "ok" as "ok" | "refused" | "throws" | "badUrl",
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "salao.localhost" }),
}));
vi.mock("@/lib/tenant-host", () => ({ resolveTenantSlug: () => "salao" }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => null } },
}));
vi.mock("@/lib/services/member-service", () => ({
  getMembership: async () => null,
}));
vi.mock("@/lib/services/organization-service", () => ({
  getOrganizationBySlug: async () => state.org,
  isAccessExpired: (org: { expired?: boolean }) => org.expired === true,
}));
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: async () => "203.0.113.7",
  checkRateLimit: async () => {
    state.rateCalls += 1;
    return { allowed: state.allowed, remaining: 0 };
  },
}));
vi.mock("@/lib/booking-upload-token", () => ({
  verifyBookingUploadToken: () => state.tokenOk,
}));
vi.mock("@/lib/services/upload-grant-service", () => ({
  // Semântica de uso único como a do banco: o 1º consumo passa, os demais não.
  consumeBookingUploadGrant: async (_bookingId: string, grant: string) => {
    state.grantCalls.push(grant);
    if (!state.grantOk || state.usedGrants.has(grant)) return false;
    state.usedGrants.add(grant);
    return true;
  },
  releaseBookingUploadGrant: async (_bookingId: string, grant: string) => {
    state.releasedGrants.push(grant);
    state.usedGrants.delete(grant);
  },
}));
vi.mock("@/lib/tenant-context", () => ({
  runWithTenant: async (_id: string, fn: () => unknown) => fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    booking: { findUnique: async () => ({ id: "booking-1" }) },
    bookingAttachment: {
      count: async () => state.attachments,
      create: async () => {
        if (state.createFails) throw new Error("falha ao gravar");
        state.created += 1;
      },
    },
  },
}));

import { POST } from "@/app/api/media/upload/route";
import {
  readLimitedFormData,
  MAX_UPLOAD_BODY_BYTES,
} from "@/lib/media-upload-body";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

function multipart(
  file: Blob | null = new Blob([PNG], { type: "image/png" }),
  withGrant = true,
  grant = "grant-1",
) {
  const form = new FormData();
  form.set("kind", "booking-reference");
  form.set("bookingId", "booking-1");
  form.set("token", "t");
  if (withGrant) form.set("grant", grant);
  form.set("expiresAt", String(Date.now() + 60_000));
  if (file) form.set("file", new File([file], "a.png", { type: "image/png" }));
  return form;
}

function request(body: BodyInit, headers: Record<string, string> = {}) {
  return new Request("http://salao.localhost/api/media/upload", {
    method: "POST",
    body,
    headers,
    // @ts-expect-error duplex é exigido por undici para corpo em stream
    duplex: "half",
  });
}

beforeEach(() => {
  state.org = { id: "org-1", status: "ACTIVE" };
  state.allowed = true;
  state.attachments = 0;
  state.created = 0;
  state.rateCalls = 0;
  state.tokenOk = true;
  state.grantOk = true;
  state.grantCalls = [];
  state.usedGrants = new Set();
  state.releasedGrants = [];
  state.createFails = false;
  state.fetchMode = "ok";
  state.fetchCalls = 0;
  process.env.CLOUDINARY_CLOUD_NAME = "demo";
  process.env.CLOUDINARY_API_KEY = "k";
  process.env.CLOUDINARY_API_SECRET = "s";
  vi.stubGlobal("fetch", async () => {
    state.fetchCalls += 1;
    if (state.fetchMode === "throws") throw new Error("rede indisponível");
    if (state.fetchMode === "refused")
      return new Response("{}", { status: 500 });
    const secureUrl =
      state.fetchMode === "badUrl"
        ? "https://evil.example.com/demo/x.png"
        : "https://res.cloudinary.com/demo/image/upload/x.png";
    return new Response(
      JSON.stringify({ secure_url: secureUrl, public_id: "x" }),
      { status: 200 },
    );
  });
});

describe("BLQ-SEC-004 — limite real do corpo", () => {
  test("Content-Length acima do limite: 413 sem ler o corpo", async () => {
    const body = new ReadableStream({
      pull() {
        throw new Error("o corpo não deveria ser lido");
      },
    });
    const response = await POST(
      request(body, {
        "content-type": "multipart/form-data; boundary=x",
        "content-length": String(MAX_UPLOAD_BODY_BYTES + 1),
      }),
    );
    expect(response.status).toBe(413);
    expect(state.fetchCalls).toBe(0);
  });

  test("sem Content-Length (stream) acima do limite: aborta com 413 ao passar do teto", async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024 * 1024;
        controller.enqueue(new Uint8Array(1024 * 1024));
        if (sent > 20 * 1024 * 1024) controller.close();
      },
    });
    const result = await readLimitedFormData(
      request(body, { "content-type": "multipart/form-data; boundary=x" }),
    );
    expect(result).toMatchObject({ ok: false, status: 413 });
    expect(sent).toBeLessThan(10 * 1024 * 1024);
  });

  test("Content-Length mentindo (menor que o corpo real): o teto de bytes lidos vale", async () => {
    const body = new Uint8Array(MAX_UPLOAD_BODY_BYTES + 10);
    const result = await readLimitedFormData(
      request(body, {
        "content-type": "multipart/form-data; boundary=x",
        "content-length": "10",
      }),
    );
    expect(result).toMatchObject({ ok: false, status: 413 });
  });

  test("Content-Length inválido e tipo que não é multipart: 400", async () => {
    expect(
      await readLimitedFormData(
        request("x", {
          "content-type": "multipart/form-data; boundary=x",
          "content-length": "abc",
        }),
      ),
    ).toMatchObject({ ok: false, status: 400 });
    expect(
      await readLimitedFormData(
        request("{}", { "content-type": "application/json" }),
      ),
    ).toMatchObject({ ok: false, status: 400 });
  });

  test("rate limit continua ANTES de ler o corpo", async () => {
    state.allowed = false;
    const body = new ReadableStream({
      pull() {
        throw new Error("o corpo não deveria ser lido");
      },
    });
    const response = await POST(
      request(body, { "content-type": "multipart/form-data; boundary=x" }),
    );
    expect(response.status).toBe(429);
    expect(state.rateCalls).toBe(1);
  });

  test("upload legítimo (PNG pequeno, token válido) continua funcionando", async () => {
    const response = await POST(request(multipart()));
    expect(response.status).toBe(200);
    expect(state.created).toBe(1);
  });

  test("arquivo com tipo declarado mas conteúdo que não é imagem: recusado", async () => {
    const response = await POST(
      request(multipart(new Blob(["não sou imagem"], { type: "image/png" }))),
    );
    expect(response.status).toBe(400);
    expect(state.fetchCalls).toBe(0);
  });
});

describe("BLQ-SEC-007 — ciclo de vida da organização", () => {
  test.each([
    ["SUSPENDED", { status: "SUSPENDED" }],
    ["CHURNED", { status: "CHURNED" }],
    ["acesso expirado", { status: "ACTIVE", expired: true }],
  ])(
    "organização %s: 403, sem ler corpo nem enviar ao Cloudinary",
    async (_name, org) => {
      state.org = { id: "org-1", ...org };
      const response = await POST(request(multipart()));
      expect(response.status).toBe(403);
      expect(state.rateCalls).toBe(0);
      expect(state.fetchCalls).toBe(0);
      expect(state.created).toBe(0);
    },
  );
});

describe("BLQ-SEC-008 — teto de anexos por reserva", () => {
  test("reserva com 3 fotos: a 4ª é recusada antes do envio", async () => {
    state.attachments = 3;
    const response = await POST(request(multipart()));
    expect(response.status).toBe(400);
    expect(state.fetchCalls).toBe(0);
    expect(state.created).toBe(0);
  });

  test("reserva com 2 fotos: a 3ª passa", async () => {
    state.attachments = 2;
    const response = await POST(request(multipart()));
    expect(response.status).toBe(200);
  });

  test("token inválido: 401 antes de contar anexos", async () => {
    state.tokenOk = false;
    const response = await POST(request(multipart()));
    expect(response.status).toBe(401);
  });
});

describe("BLQ-SEC-008 — grant de uso único por foto", () => {
  test("upload legítimo consome exatamente um grant", async () => {
    const response = await POST(request(multipart()));
    expect(response.status).toBe(200);
    expect(state.grantCalls).toEqual(["grant-1"]);
  });

  test("sem grant: 401, nada é enviado ao Cloudinary", async () => {
    const response = await POST(request(multipart(undefined, false)));
    expect(response.status).toBe(401);
    expect(state.grantCalls).toEqual([]);
    expect(state.fetchCalls).toBe(0);
    expect(state.created).toBe(0);
  });

  test("grant já usado, vencido ou forjado (consumo recusado): 401, nada é enviado", async () => {
    state.grantOk = false;
    const response = await POST(request(multipart()));
    expect(response.status).toBe(401);
    expect(state.fetchCalls).toBe(0);
    expect(state.created).toBe(0);
  });

  test("o grant não é gasto quando outra barreira já barra a requisição", async () => {
    state.tokenOk = false;
    expect((await POST(request(multipart()))).status).toBe(401);
    state.tokenOk = true;
    state.attachments = 3;
    expect((await POST(request(multipart()))).status).toBe(400);
    state.attachments = 0;
    state.org = { id: "org-1", status: "SUSPENDED" };
    expect((await POST(request(multipart()))).status).toBe(403);
    state.org = { id: "org-1", status: "ACTIVE" };
    state.allowed = false;
    expect((await POST(request(multipart()))).status).toBe(429);
    expect(state.grantCalls).toEqual([]);
  });
});

describe("BLQ-SEC-008 — validar antes de gastar e devolver em falha (reenvio seguro)", () => {
  test("arquivo inválido: 400 e o grant NÃO é gasto", async () => {
    const response = await POST(
      request(multipart(new Blob(["não sou imagem"], { type: "image/png" }))),
    );
    expect(response.status).toBe(400);
    expect(state.grantCalls).toEqual([]);
    expect(state.usedGrants.size).toBe(0);
  });

  test("provedor sem configuração: 503 e o grant NÃO é gasto", async () => {
    delete process.env.CLOUDINARY_API_SECRET;
    const response = await POST(request(multipart()));
    expect(response.status).toBe(503);
    expect(state.grantCalls).toEqual([]);
  });

  test.each([
    ["provedor recusa o envio", "refused", 502],
    ["erro de rede com o provedor", "throws", null],
    ["resposta do provedor com URL inválida", "badUrl", 502],
  ] as const)(
    "%s: o grant é devolvido e o reenvio com o mesmo grant funciona",
    async (_name, mode, status) => {
      state.fetchMode = mode;
      const failed = await POST(request(multipart())).then(
        (response) => response.status,
        () => null, // a exceção sobe (500 do framework); o finally ainda devolve o grant
      );
      expect(failed).toBe(status);
      expect(state.created).toBe(0);
      expect(state.releasedGrants).toEqual(["grant-1"]);

      state.fetchMode = "ok";
      const retry = await POST(request(multipart()));
      expect(retry.status).toBe(200);
      expect(state.created).toBe(1);
    },
  );

  test("falha ao gravar o anexo: o grant é devolvido", async () => {
    state.createFails = true;
    await POST(request(multipart())).catch(() => null);
    expect(state.releasedGrants).toEqual(["grant-1"]);
    expect(state.created).toBe(0);
  });

  test("sucesso: o grant NÃO é devolvido (uso único) e o reuso é recusado", async () => {
    expect((await POST(request(multipart()))).status).toBe(200);
    expect(state.releasedGrants).toEqual([]);
    expect((await POST(request(multipart()))).status).toBe(401);
    expect(state.created).toBe(1);
  });

  test("grant inválido (já usado por outra requisição) nunca é devolvido por quem falhou em autenticar", async () => {
    state.usedGrants.add("grant-1");
    expect((await POST(request(multipart()))).status).toBe(401);
    expect(state.releasedGrants).toEqual([]);
    expect(state.usedGrants.has("grant-1")).toBe(true);
  });
});

describe("a interface envia três fotos em paralelo", () => {
  test("3 requisições simultâneas, um grant cada: as 3 passam", async () => {
    const responses = await Promise.all(
      ["g1", "g2", "g3"].map((grant) =>
        POST(request(multipart(undefined, true, grant))),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(state.created).toBe(3);
  });

  test("3 requisições simultâneas com o MESMO grant: só uma passa", async () => {
    const responses = await Promise.all(
      [0, 1, 2].map(() => POST(request(multipart(undefined, true, "so-um")))),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 401, 401]);
    expect(state.created).toBe(1);
  });
});
