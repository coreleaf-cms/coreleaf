import { expect, type Page, test } from "@playwright/test";
import { ADMIN } from "./site.ts";
import { zipOf } from "./zip.ts";

// Activating a theme changes this site's public pages: one language after the other.
test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] } });

/** A version of a Liquid theme: 1.0.0 has an accent token, 1.1.0 a footer menu location. */
function themeZip(name: string, version: string) {
  const old = version === "1.0.0";
  return zipOf({
    "package.json": JSON.stringify({ name, version }),
    "theme.json": JSON.stringify({
      engines: { cms: ">=0.0.0" },
      tokens: { colors: old ? { accent: "#123456" } : {} },
      ...(!old && { menuLocations: { footer: { label: "Footer", translations: { es: "Pie" } } } }),
    }),
    "templates/index.liquid": `<main>${name} ${version}</main>`,
  });
}

async function signIn(page: Page) {
  await page.goto("/admin/sign-in");
  await page.locator('input[type="email"]').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/admin\/$/);
}

async function upload(page: Page, label: string, button: string, zip: Uint8Array) {
  await page.getByLabel(label).setInputFiles({
    name: "theme.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip),
  });
  await page.getByRole("button", { name: button, exact: true }).click();
}

async function home(page: Page): Promise<string> {
  const response = await page.request.get("/");
  return response.text();
}

const LANGUAGES = {
  English: {
    locale: "en-US",
    uploadTheme: "Upload a theme",
    upload: "Upload",
    uploaded: (version: string) => `${version} was uploaded`,
    activate: "Activate",
    activateTitle: (name: string) => `Activate ${name} 1.0.0?`,
    confirmActivate: "Activate",
    update: "Update to 1.1.0",
    updateTitle: (name: string) => `Use ${name} 1.1.0?`,
    location: "Footer",
    tokens: "Token overrides not used with this version",
    useVersion: (version: string) => `Use ${version}`,
    rollback: "Roll back to 1.0.0",
    rollbackTitle: (name: string) => `Use ${name} 1.0.0?`,
  },
  Spanish: {
    locale: "es-ES",
    uploadTheme: "Subir un tema",
    upload: "Subir",
    uploaded: (version: string) => `${version}. No se ha ejecutado`,
    activate: "Activar",
    activateTitle: (name: string) => `¿Activar ${name} 1.0.0?`,
    confirmActivate: "Activar",
    update: "Actualizar a 1.1.0",
    updateTitle: (name: string) => `¿Usar ${name} 1.1.0?`,
    location: "Pie",
    tokens: "Tokens personalizados que no se usarán con esta versión",
    useVersion: (version: string) => `Usar ${version}`,
    rollback: "Volver a 1.0.0",
    rollbackTitle: (name: string) => `¿Usar ${name} 1.0.0?`,
  },
} as const;

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(`in ${language}`, () => {
    test.use({ locale: words.locale });
    const name = `theme-aurora-${words.locale.slice(0, 2)}`;

    test("activates an uploaded theme at its version, updates it after a dry run, and rolls it back", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await signIn(page);
      await page.goto("/admin/appearance/theme");
      await upload(page, words.uploadTheme, words.upload, themeZip(name, "1.0.0"));
      await expect(page.getByRole("status")).toContainText(words.uploaded("1.0.0"));

      // The dialog names the version that will run.
      await page.getByRole("button", { name: `${words.activate} ${name}` }).click();
      const activation = page.getByRole("dialog", { name: words.activateTitle(name) });
      await activation.getByRole("button", { name: words.confirmActivate, exact: true }).click();
      await expect(activation).toBeHidden();
      expect(await home(page)).toContain(`${name} 1.0.0`);
      const origin = new URL(page.url()).origin;
      const tokens = await page.request.put("/api/appearance/tokens", {
        headers: { origin },
        data: { overrides: { colors: { accent: "#654321" } } },
      });
      expect(tokens.ok()).toBe(true);

      // A newer upload only offers the update.
      await upload(page, words.uploadTheme, words.upload, themeZip(name, "1.1.0"));
      expect(await home(page)).toContain(`${name} 1.0.0`);
      await page.getByRole("button", { name: `${words.update} ${name}` }).click();
      const update = page.getByRole("dialog", { name: words.updateTitle(name) });
      await expect(update).toContainText(words.location);
      await expect(update).toContainText(words.tokens);
      await expect(update).toContainText("colors.accent");
      await update.getByRole("button", { name: words.useVersion("1.1.0") }).click();
      await expect(update).toBeHidden();
      expect(await home(page)).toContain(`${name} 1.1.0`);

      await page.getByRole("button", { name: `${words.rollback} ${name}` }).click();
      const rollback = page.getByRole("dialog", { name: words.rollbackTitle(name) });
      await rollback.getByRole("button", { name: words.useVersion("1.0.0") }).click();
      await expect(rollback).toBeHidden();
      expect(await home(page)).toContain(`${name} 1.0.0`);
      await expect(page.getByRole("button", { name: `${words.rollback} ${name}` })).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  });
}
