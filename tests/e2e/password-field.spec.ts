import { test, expect } from "@playwright/test";

/** Campo de senha nova: orienta antes de enviar e sugere senha forte. */

test.describe("senha no cadastro", () => {
  test("avisa o que falta, mostra a força e deixa o gerenciador de senhas ajudar", async ({ page }) => {
    await page.goto("/sign-up");
    const field = page.getByLabel("Password", { exact: true });

    await expect(field).toHaveAttribute("autocomplete", "new-password");
    await expect(field).toHaveAttribute("minlength", "12");
    await expect(field).toHaveAttribute("passwordrules", /minlength: 12/);

    await field.fill("Ab3$efgh!jk"); // 11
    await expect(page.getByText("1 more character needed")).toBeVisible();

    await field.fill("Password123456");
    await expect(page.getByText("This password is too common")).toBeVisible();

    await field.fill("k7#Rw9!pQz2@mN4x");
    await expect(page.getByText("Strong", { exact: true })).toBeVisible();
  });

  test("'Suggest a strong password' preenche, mostra a senha e avisa para salvá-la", async ({ page }) => {
    await page.goto("/sign-up");
    await page.getByRole("button", { name: "Suggest a strong password" }).click();

    const field = page.getByLabel("Password", { exact: true });
    await expect(field).toHaveAttribute("type", "text");
    expect((await field.inputValue()).length).toBe(20);
    await expect(page.getByText("Strong", { exact: true })).toBeVisible();
    await expect(page.getByText(/save it in your password manager/i)).toBeVisible();
  });
});
