import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * app/superadmin/_lib/require-superadmin.ts é a única guarda do /superadmin
 * e tinha zero cobertura de teste (confirmado por grep em todo tests/) --
 * diferente de action-rbac.test.ts/mfa-enforcement.test.ts, que evitam
 * mockar next/headers por já cobrirem a MESMA lógica de autorização via uma
 * função pura separada (hasPermission/getMembership), aqui a checagem
 * inteira vive dentro desta única função -- não existe um primitivo
 * separado pra exercitar sem mockar next/headers e next/navigation. É a
 * única exceção deliberada a essa convenção, só por não haver outra forma
 * de cobrir isto.
 */
const getSession = vi.fn();
// Requisito: para quem não é super admin o painel não existe (404, não redirect).
const notFoundMock = vi.fn(() => {
  throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/navigation", () => ({ notFound: notFoundMock }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));

afterEach(() => {
  getSession.mockReset();
  notFoundMock.mockClear();
});

describe("requireSuperadmin", () => {
  test("sem sessão, responde 404 e não retorna", async () => {
    getSession.mockResolvedValue(null);
    const { requireSuperadmin } = await import("@/app/superadmin/_lib/require-superadmin");

    await expect(requireSuperadmin()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  test("usuário autenticado sem role superadmin recebe 404", async () => {
    getSession.mockResolvedValue({ user: { role: "owner" }, session: {} });
    const { requireSuperadmin } = await import("@/app/superadmin/_lib/require-superadmin");

    await expect(requireSuperadmin()).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  test("usuário com role superadmin passa e recebe a sessão", async () => {
    const session = { user: { role: "superadmin" }, session: { id: "s1" } };
    getSession.mockResolvedValue(session);
    const { requireSuperadmin } = await import("@/app/superadmin/_lib/require-superadmin");

    await expect(requireSuperadmin()).resolves.toEqual(session);
    expect(notFoundMock).not.toHaveBeenCalled();
  });
});
