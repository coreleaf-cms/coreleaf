import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * Two plugins that write the same tag in the head of public pages (ADR 0048):
 * activating the second asks whether to replace the first or keep both, in
 * English and in Spanish. Serial: both change the whole site's head.
 */
test.use({ storageState: sessionFile("admin") });
test.describe.configure({ mode: "serial" });

const LANGUAGES = {
  en: {
    locale: "en-US",
    install: "Install",
    approve: "Approve permissions",
    activate: "Activate",
    deactivate: "Deactivate",
    titleOne: "Activate Previews One?",
    keysOne: "Previews One and SEO both write og:title.",
    replaceSeo: "Deactivate SEO and activate",
    title: "Activate Previews Two?",
    keys: "Previews Two and Previews One both write og:title.",
    keep: "Keep both",
    replace: "Deactivate Previews One and activate",
    notice: "Two active plugins write the same tags in the head of your pages",
  },
  es: {
    locale: "es-ES",
    install: "Instalar",
    approve: "Aprobar permisos",
    activate: "Activar",
    deactivate: "Desactivar",
    titleOne: "¿Activar Previews One?",
    keysOne: "Previews One y SEO escriben og:title.",
    replaceSeo: "Desactivar SEO y activar",
    title: "¿Activar Previews Two?",
    keys: "Previews Two y Previews One escriben og:title.",
    keep: "Mantener los dos",
    replace: "Desactivar Previews One y activar",
    notice: "Dos plugins activos escriben las mismas etiquetas en el encabezado de tus páginas",
  },
} as const;

type Words = (typeof LANGUAGES)[keyof typeof LANGUAGES];

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Installs and approves a plugin the first time; then it can be activated. */
async function ready(page: Page, words: Words, label: string) {
  await page.goto("/admin/plugins");
  const install = button(page, `${words.install} ${label}`);
  const activate = button(page, `${words.activate} ${label}`);
  await expect(install.or(activate)).toBeVisible();
  if (await install.isVisible()) {
    await install.click();
    const approve = button(page, `${words.approve} ${label}`);
    await approve.click();
    await expect(approve).toHaveCount(0);
  }
  await expect(activate).toBeVisible();
}

const ogTitle = async (page: Page) => {
  const html = await (await page.request.get("/")).text();
  return [...html.matchAll(/<meta property="og:title" content="([^"]*)"\/>/g)].map((m) => m[1]);
};

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(language, () => {
    test.use({ locale: words.locale });

    test(`tells the admin that two plugins write the same tag, and lets them choose (${language})`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await ready(page, words, "Previews One");
      await button(page, `${words.activate} Previews One`).click();
      // The bundled seo plugin writes og:* too: Previews One replaces it.
      const first = page.getByRole("dialog", { name: words.titleOne });
      await expect(first).toContainText(words.keysOne);
      await first.getByRole("button", { name: words.replaceSeo }).click();
      await expect(button(page, `${words.deactivate} Previews One`)).toBeVisible();
      await expect(button(page, `${words.activate} SEO`)).toBeVisible();
      expect(await ogTitle(page)).toEqual(["Previews One"]);

      await ready(page, words, "Previews Two");
      await button(page, `${words.activate} Previews Two`).click();
      const dialog = page.getByRole("dialog", { name: words.title });
      await expect(dialog).toContainText(words.keys);
      if (language === "en") {
        // Both run: the one activated last wins the tag, and System says so.
        await dialog.getByRole("button", { name: words.keep }).click();
        await expect(button(page, `${words.deactivate} Previews Two`)).toBeVisible();
        await expect(button(page, `${words.deactivate} Previews One`)).toBeVisible();
        expect(await ogTitle(page)).toEqual(["Previews Two"]);
        await page.goto("/admin/settings/system");
        await expect(page.getByText(words.notice)).toBeVisible();
        await expect(page.getByText("@e2e/og-one,@e2e/og-two")).toBeVisible();
        await page.goto("/admin/plugins");
        await button(page, `${words.deactivate} Previews One`).click();
      } else {
        // Replacing deactivates the other in the same step: no notice.
        await dialog.getByRole("button", { name: words.replace }).click();
        await expect(button(page, `${words.deactivate} Previews Two`)).toBeVisible();
        await expect(button(page, `${words.activate} Previews One`)).toBeVisible();
        expect(await ogTitle(page)).toEqual(["Previews Two"]);
        await page.goto("/admin/settings/system");
        await expect(page.getByText(words.notice)).toHaveCount(0);
        await page.goto("/admin/plugins");
      }
      await button(page, `${words.deactivate} Previews Two`).click();
      await expect(button(page, `${words.activate} Previews Two`)).toBeVisible();
      // The bundled one comes back, alone: the site is as it was.
      await button(page, `${words.activate} SEO`).click();
      await expect(button(page, `${words.deactivate} SEO`)).toBeVisible();
      expect(await ogTitle(page)).toHaveLength(1);
      expect(errors).toEqual([]);
    });
  });
}
