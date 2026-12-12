import { test, expect } from "@playwright/test";
import { getRootUrl } from "@/lib/tenant-host";

/**
 * O botão de cada cartão de destaque fica em uma linha, abaixo do título e
 * dentro do cartão, nas larguras de iPhone (print de produção de 12/12: o
 * botão quebrava em duas linhas e cobria o título).
 */

test.use({ locale: "pt-BR" });

for (const width of [320, 390]) {
  test(`cartões de destaque não sobrepõem texto em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() =>
      window.localStorage.setItem("bladiq:app-intro:v1", "done"),
    );
    await page.goto(getRootUrl("/").replace("://", "://app."));
    const slides = page.locator(
      '[aria-roledescription="slide"]:has([data-slot="promo-cta"])',
    );
    await expect(slides.first()).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: "Apresentação do Bladiq" }),
    ).toHaveCount(0);

    const problems = await slides.evaluateAll((cards) =>
      cards.flatMap((card, index) => {
        const cta = card.querySelector('[data-slot="promo-cta"]');
        const title = card.querySelector('[data-slot="promo-title"]');
        if (!cta || !title) return [`slide ${index}: sem título ou botão`];
        const c = card.getBoundingClientRect();
        const b = cta.getBoundingClientRect();
        const t = title.getBoundingClientRect();
        const found: string[] = [];
        if (b.height > 44) found.push(`slide ${index}: botão com ${Math.round(b.height)}px (duas linhas)`);
        if (b.top < t.bottom + 8) found.push(`slide ${index}: botão encosta no título`);
        if (b.right > c.right - 8 || b.bottom > c.bottom - 8) found.push(`slide ${index}: botão fora do cartão`);
        return found;
      }),
    );

    expect(problems).toEqual([]);
  });
}
