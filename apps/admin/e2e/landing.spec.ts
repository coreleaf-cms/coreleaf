import { expect, type Page, test } from "@playwright/test";
import { ADMIN } from "./site.ts";

/**
 * A landing site without posts (ADR 0046): deactivating posts says that `/`
 * would be left empty and offers a page as the front page in the same step;
 * deactivating it anyway leaves `/` a 404 with the theme's template, and
 * System and Reading say so. In English, then in Spanish, on its own site.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] } });

const LANGUAGES = {
  en: {
    locale: "en-US",
    deactivate: "Deactivate Posts",
    activate: "Activate Posts",
    title: "Deactivate Posts?",
    lost: /Posts: \d+ address(es)? stops? working\./,
    emptied: "without it, the front page would be empty",
    front: "Front page",
    use: "Use this page and deactivate",
    anyway: "Deactivate anyway",
    system: "Your site has no front page: choose one in Reading.",
    reading: "Your site has no front page",
  },
  es: {
    locale: "es-ES",
    deactivate: "Desactivar Entradas",
    activate: "Activar Entradas",
    title: "¿Desactivar Entradas?",
    // A content type's label is its definition's, which is not translated.
    lost: /Posts: \d+ direcci(ón deja|ones dejan) de funcionar\./,
    emptied: "sin él, la portada quedaría vacía",
    front: "Portada",
    use: "Usar esta página y desactivar",
    anyway: "Desactivar de todos modos",
    system: "Tu sitio no tiene portada: elige una en Lectura.",
    reading: "Tu sitio no tiene portada",
  },
} as const;

async function signIn(page: Page) {
  await page.goto("/admin/sign-in");
  await page.locator('input[type="email"]').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/admin\/$/);
}

const origin = (page: Page) => ({ origin: new URL(page.url()).origin });

async function create(page: Page, collection: string, title: string) {
  const response = await page.request.post(`/api/collections/${collection}/entries`, {
    headers: origin(page),
    data: { values: { title }, status: "published" },
  });
  expect(response.status()).toBe(201);
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(language, () => {
    test.use({ locale: words.locale });

    test(`turns posts off on a landing site, with a front page or without one (${language})`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await signIn(page);
      const landing = `Landing ${language}`;
      await create(page, "posts", `Hello ${language}`);
      await create(page, "pages", landing);
      // `/` shows the posts again, whatever the language before chose.
      await page.request.put("/api/settings", {
        headers: origin(page),
        data: { values: { "reading.frontPage": "posts" } },
      });
      expect((await page.request.get("/")).status()).toBe(200);

      // The dry run: the addresses that stop working, and `/` left empty.
      await page.goto("/admin/plugins");
      await button(page, words.deactivate).click();
      const dialog = page.getByRole("dialog", { name: words.title });
      await expect(dialog.getByText(words.lost)).toBeVisible();
      await expect(dialog.getByText(words.emptied)).toBeVisible();

      if (language === "en") {
        // The landing page becomes the front page, then posts go: `/` shows it.
        await expect(button(page, words.use)).toBeDisabled();
        await dialog.getByLabel(words.front, { exact: true }).selectOption({ label: landing });
        await button(page, words.use).click();
        await expect(button(page, words.activate)).toBeVisible();
        const home = await page.request.get("/");
        expect(home.status()).toBe(200);
        expect(await home.text()).toContain(landing);
        await page.goto("/admin/settings/system");
        await expect(page.getByText(words.system)).toHaveCount(0);
      } else {
        // Deactivated anyway: `/` is the theme's 404, and System and Reading say why.
        await button(page, words.anyway).click();
        await expect(button(page, words.activate)).toBeVisible();
        const home = await page.request.get("/");
        expect(home.status()).toBe(404);
        expect(await home.text()).toContain("</html>");
        await page.goto("/admin/settings/system");
        await expect(page.getByText(words.system)).toBeVisible();
        await page.goto("/admin/settings/reading");
        await expect(page.getByRole("status").filter({ hasText: words.reading })).toBeVisible();
      }

      // Posts come back: `/` follows Reading again.
      await page.goto("/admin/plugins");
      await button(page, words.activate).click();
      await expect(button(page, words.deactivate)).toBeVisible();
      expect((await page.request.get("/")).status()).toBe(200);
      expect(errors).toEqual([]);
    });
  });
}
