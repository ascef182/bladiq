import { randomUUID } from "node:crypto";
import { test, expect, type Browser } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getRootUrl, getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Introdução do app (app.bladiq.com), em até 3 telas: aparece só para quem
 * não está conectado e ainda não viu; some com "Começar" ou "Pular" e não
 * volta; funciona com botões, teclado e arrastar; não interrompe links de
 * negócio nem buscas; e não quebra com o armazenamento do navegador bloqueado.
 * É independente do cadastro de negócios (business-onboarding.spec.ts).
 */

const FLAG_KEY = "bladiq:app-intro:v1";
const SLIDE_1 = "Seu próximo cuidado começa aqui.";
const SLIDE_2 = "Seu horário. Do seu jeito.";
const SLIDE_3 = "Tudo organizado em um só lugar.";
const suffix = randomUUID().slice(0, 6);
const org = { id: randomUUID(), slug: `intro-${suffix}` };
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

test.use({ locale: "pt-BR" });

test.beforeAll(async () => {
  assertSafeToSeed();
  await prisma.organization.create({
    data: {
      id: org.id,
      name: "Barbearia Intro",
      slug: org.slug,
      timezone: "America/Sao_Paulo",
    },
  });
});

test.afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

const flag = (page: import("@playwright/test").Page) =>
  page.evaluate((key) => localStorage.getItem(key), FLAG_KEY);

test.describe("primeira visita, sem login", () => {
  test("mostra a introdução e avança por botão até 'Começar'", async ({
    page,
  }) => {
    await page.goto(getTenantUrl("app"));
    const dialog = page.getByRole("dialog", { name: "Apresentação do Bladiq" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("heading", { name: SLIDE_1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pular" })).toBeVisible();

    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: SLIDE_2 })).toBeVisible();
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: SLIDE_3 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continuar" })).toHaveCount(
      0,
    );

    await page.getByRole("button", { name: "Começar" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await flag(page)).toBe("done");
    // Sem login obrigatório: a descoberta de negócios segue aberta.
    await expect(page.getByPlaceholder(/Pesquise|Search/i)).toBeVisible();
  });

  test("'Pular' funciona em qualquer tela, grava e não volta ao recarregar", async ({
    page,
  }) => {
    await page.goto(getTenantUrl("app"));
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: SLIDE_2 })).toBeVisible();
    await page.getByRole("button", { name: "Pular" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await flag(page)).toBe("skipped");

    await page.reload();
    await expect(page.getByPlaceholder(/Pesquise|Search/i)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("teclado: setas navegam e Esc pula", async ({ page }) => {
    await page.goto(getTenantUrl("app"));
    await expect(page.getByRole("dialog")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("heading", { name: SLIDE_2 })).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("heading", { name: SLIDE_1 })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await flag(page)).toBe("skipped");
  });

  test("desktop: arrastar com o mouse troca de tela", async ({ page }) => {
    await page.goto(getTenantUrl("app"));
    await expect(page.getByRole("heading", { name: SLIDE_1 })).toBeVisible();
    const track = page.getByRole("dialog").locator("div.snap-x");
    const box = (await track.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height / 2, {
      steps: 10,
    });
    await page.mouse.up();
    await expect(page.getByRole("heading", { name: SLIDE_2 })).toBeVisible();
  });
});

test.describe("celular: gesto de arrastar", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("arrastar com o dedo para a esquerda avança e para a direita volta, sem rolagem lateral da página", async ({
    page,
  }) => {
    await page.goto(getTenantUrl("app"));
    await expect(page.getByRole("heading", { name: SLIDE_1 })).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (fromX: number, toX: number) => {
      const y = 380;
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: fromX, y }],
      });
      for (let step = 1; step <= 10; step++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: fromX + ((toX - fromX) * step) / 10, y }],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    };

    await swipe(330, 60);
    await expect(page.getByRole("heading", { name: SLIDE_2 })).toBeVisible();
    await swipe(60, 330);
    await expect(page.getByRole("heading", { name: SLIDE_1 })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    // O botão acompanha o último slide.
    await swipe(330, 60);
    await swipe(330, 60);
    await expect(page.getByRole("button", { name: "Começar" })).toBeVisible();
  });
});

test.describe("quando a introdução NÃO aparece", () => {
  test("quem já concluiu ou pulou, mesmo em outra aba, não vê de novo", async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: "pt-BR" });
    await context.addInitScript(
      (key) => localStorage.setItem(key, "done"),
      FLAG_KEY,
    );
    const page = await context.newPage();
    await page.goto(getTenantUrl("app"));
    await expect(page.getByPlaceholder(/Pesquise|Search/i)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await context.close();
  });

  test("busca ou categoria na URL não é interrompida", async ({ page }) => {
    await page.goto(getTenantUrl("app", "/?q=barbearia"));
    await expect(page.getByPlaceholder(/Pesquise|Search/i)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("link direto de negócio (e o QR code, que é o mesmo endereço) abre a página do negócio, sem introdução", async ({
    page,
  }) => {
    await page.goto(getTenantUrl(org.slug));
    await expect(page.getByText("Barbearia Intro").first()).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "Apresentação do Bladiq" }),
    ).toHaveCount(0);
    expect(await flag(page)).toBeNull();
  });
});

test.describe("sessão ativa", () => {
  const email = `intro-${suffix}@example.com`;
  const password = "e2e-intro-password-1";

  async function signUp(browser: Browser) {
    const context = await browser.newContext({ locale: "en-US" });
    const page = await context.newPage();
    await page.addInitScript(() =>
      localStorage.setItem("aparatus:tour-dismissed", "1"),
    );
    await page.goto(getTenantUrl(org.slug, "/sign-up"));
    await page.getByLabel("Name").fill("Pessoa Intro");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/onboarding/, { timeout: 45_000 });
    return { context, page };
  }

  test.afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.account.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

  test("quem está conectado entra direto, sem sinalizador neste navegador", async ({
    browser,
  }) => {
    const { context, page } = await signUp(browser);
    await page.goto(getTenantUrl("app"));
    await expect(page.getByPlaceholder(/Search/i)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await flag(page)).toBeNull();
    await context.close();
  });
});

test.describe("navegador sem acesso ao armazenamento local", () => {
  test("a introdução funciona, 'Pular' fecha e nada quebra", async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: "pt-BR" });
    await context.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("bloqueado", "SecurityError");
        },
      });
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(getTenantUrl("app"));
    await expect(page.getByRole("heading", { name: SLIDE_1 })).toBeVisible();
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: SLIDE_2 })).toBeVisible();
    await page.getByRole("button", { name: "Pular" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByPlaceholder(/Pesquise|Search/i)).toBeVisible();
    expect(pageErrors).toEqual([]);
    await context.close();
  });
});

test("o link 'Quero marcar um horário' do site leva à raiz do app e a introdução aparece lá, não no site", async ({
  page,
}) => {
  await page.goto(getRootUrl("/"));
  await expect(
    page.getByRole("dialog", { name: "Apresentação do Bladiq" }),
  ).toHaveCount(0);
  await page.goto(getTenantUrl("app"));
  await expect(
    page.getByRole("dialog", { name: "Apresentação do Bladiq" }),
  ).toBeVisible();
});
