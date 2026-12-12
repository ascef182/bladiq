import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getRootDomain, getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";

/**
 * Cadastro de negócio (3 passos), pelo caminho real e em português:
 * validação por campo, grupos e especialidades, máscara de CEP, endereço da
 * página, voltar sem perder dados e o aceite obrigatório. A criação de fato
 * (CNPJ, categoria gravada, aceite da LGPD) é coberta em company-details.spec.ts.
 * Um único cadastro de dono (limite de 5 por minuto em lib/auth.ts).
 */

const PASSWORD = "e2e-onboarding-password-1";
const suffix = randomUUID().slice(0, 6);
const ownerEmail = `owner-onb-${suffix}@example.com`;
const seedOrg = { id: randomUUID(), slug: `onb-base-${suffix}` };
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

test.describe.configure({ mode: "serial" });

test.describe("Cadastro de negócio", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    assertSafeToSeed();
    await prisma.organization.create({
      data: {
        id: seedOrg.id,
        name: "Onboarding Base",
        slug: seedOrg.slug,
        timezone: "America/Sao_Paulo",
        defaultLocale: "en",
      },
    });
    const context = await browser.newContext();
    page = await context.newPage();
    await page.addInitScript(() =>
      localStorage.setItem("aparatus:tour-dismissed", "1"),
    );
    await page.goto(getTenantUrl(seedOrg.slug, "/sign-up"));
    await page.getByLabel("Name").fill("Owner Onboarding");
    await page.getByLabel("Email").fill(ownerEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/onboarding/, { timeout: 45_000 });
    // Daqui em diante, tudo em português.
    // Inclui o aceite do aviso de cookies, como uma pessoa faria: o banner fixo cobre o botão "Continuar".
    await context.addCookies([
      { name: "NEXT_LOCALE", value: "pt", url: `http://${getRootDomain()}` },
      {
        name: "bladiq-cookie-consent",
        value: "1",
        url: `http://${getRootDomain()}`,
      },
    ]);
    await page.goto("/onboarding");
  });

  test.afterAll(async () => {
    await page.context().close();
    const users = await prisma.user.findMany({
      where: { email: ownerEmail },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.organization.deleteMany({ where: { id: seedOrg.id } });
    await prisma.$disconnect();
  });

  test("passo 1: vazio não avança e explica o que falta, em português", async () => {
    await expect(page.getByText("Passo 1 de 3 · Seu negócio")).toBeVisible();
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(
      page.getByText("Informe o nome do seu negócio (de 2 a 80 letras)."),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Escolha o grupo e a especialidade que mais se parecem com o seu negócio.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Passo 1 de 3 · Seu negócio")).toBeVisible();
    await expect(page.getByLabel("Nome do negócio")).toBeFocused();
  });

  test("passo 1: especialidades mudam com o grupo e a escolha anterior é descartada", async () => {
    await page.getByLabel("Nome do negócio").fill("Barbearia do Zé");
    await expect(
      page.getByText("Informe o nome do seu negócio (de 2 a 80 letras)."),
    ).toHaveCount(0);

    await page.getByRole("button", { name: /^Cabelo/ }).click();
    await expect(
      page.getByRole("button", { name: "Barbearia", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Barbearia", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Barbearia", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: /^Unhas/ }).click();
    await expect(
      page.getByRole("button", { name: "Barbearia", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Manicure e pedicure" }),
    ).toHaveAttribute("aria-pressed", "false");

    // Sem escolher a nova especialidade, não passa.
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(
      page.getByText(
        "Escolha o grupo e a especialidade que mais se parecem com o seu negócio.",
      ),
    ).toBeVisible();

    await page.getByRole("button", { name: /^Cabelo/ }).click();
    await page.getByRole("button", { name: "Barbearia", exact: true }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByText("Passo 2 de 3 · Localização")).toBeVisible();
  });

  test("passo 2: erros por campo, máscara de CEP e endereço da página", async () => {
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByText("Digite um CEP com 8 números.")).toBeVisible();
    await expect(page.getByText("Informe a cidade.")).toBeVisible();
    await expect(page.getByText("Informe a rua e o número.")).toBeVisible();

    // O endereço da página nasceu do nome, sem acento.
    await expect(page.getByLabel("Endereço da sua página")).toHaveValue(
      "barbearia-do-ze",
    );

    await page.getByLabel("CEP").fill("01310100");
    await expect(page.getByLabel("CEP")).toHaveValue("01310-100");
    // A consulta ao ViaCEP termina (achou ou não, sem rede inclusive) e nada trava o preenchimento manual.
    await expect(page.getByRole("status")).not.toHaveText(/Buscando/, {
      timeout: 10_000,
    });
    await page.getByLabel("Cidade", { exact: true }).fill("São Paulo");
    await page.getByLabel("Rua e número").fill("Av. Paulista, 1000");
    await expect(page.getByLabel("Cidade", { exact: true })).toHaveValue(
      "São Paulo",
    );

    // Nome reservado é recusado; caracteres inválidos são trocados por hífen enquanto digita.
    const slug = page.getByLabel("Endereço da sua página");
    await slug.fill("admin");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(
      page.getByText("Esse endereço é reservado. Escolha outro."),
    ).toBeVisible();
    await slug.fill("Meu Salão Top");
    await expect(slug).toHaveValue("meu-salao-top");
    await expect(
      page.getByText(`meu-salao-top.${getRootDomain()}`),
    ).toBeVisible();
  });

  test("voltar e avançar não apagam nada do que foi preenchido", async () => {
    await page.getByRole("button", { name: "Voltar" }).click();
    await expect(page.getByLabel("Nome do negócio")).toHaveValue(
      "Barbearia do Zé",
    );
    await expect(
      page.getByRole("button", { name: "Barbearia", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByLabel("CEP")).toHaveValue("01310-100");
    await expect(page.getByLabel("Rua e número")).toHaveValue(
      "Av. Paulista, 1000",
    );
    await expect(page.getByLabel("Endereço da sua página")).toHaveValue(
      "meu-salao-top",
    );
  });

  test("passo 3: contatos opcionais são validados e o aceite é obrigatório", async () => {
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByText("Passo 3 de 3 · Detalhes")).toBeVisible();

    await page.getByLabel(/Telefone para os clientes/).fill("123");
    await page.getByLabel(/E-mail de contato/).fill("contato@");
    await page.getByRole("button", { name: "Criar negócio" }).click();
    await expect(
      page.getByText("Use o formato (11) 90000-0000."),
    ).toBeVisible();
    await expect(
      page.getByText("Esse e-mail parece incompleto."),
    ).toBeVisible();
    await expect(
      page.getByText("Para criar o negócio é preciso aceitar o acordo."),
    ).toBeVisible();
    // Nada foi criado.
    expect(
      await prisma.organization.count({ where: { slug: "meu-salao-top" } }),
    ).toBe(0);
  });

  test("no celular: sem rolagem lateral e a barra de ações fica sempre visível", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("Passo 3 de 3 · Detalhes")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    const submit = page.getByRole("button", { name: "Criar negócio" });
    await expect(submit).toBeInViewport();
    await page.getByRole("button", { name: "Voltar" }).click();
    await expect(
      page.getByRole("button", { name: "Continuar" }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
});
