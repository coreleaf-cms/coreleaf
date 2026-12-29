import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";
import { zipOf } from "./zip.ts";

// Activating and deactivating plugins changes the site: one language after the other.
test.describe.configure({ mode: "serial" });

/**
 * A plugin that declares its own collection (ADR 0044); with `permalink`,
 * its URL pattern follows its setting (ADR 0047).
 */
function shopZip(name: string, label: string, slug: string, permalink?: string) {
  return zipOf({
    "package.json": JSON.stringify({ name, version: "1.0.0", type: "module" }),
    "plugin.json": JSON.stringify({
      name,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label },
      permissions: {
        "content:define": { slugs: [slug] },
        ...(permalink !== undefined && { settings: true }),
      },
      ...(permalink !== undefined && {
        settings: [{ name: "permalink", label: "Permalink", type: "text", default: permalink }],
      }),
      collections: [
        {
          slug,
          labels: { singular: "Product", plural: "Products" },
          fields: [{ name: "title", label: "Title", type: "text" }],
          ...(permalink !== undefined && { routing: { pattern: { setting: "permalink" } } }),
        },
      ],
    }),
    "dist/index.js": "export default {};\n",
  });
}

async function call(page: Page, path: string, data: unknown): Promise<unknown> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, { method: "POST", headers: { origin }, data });
  if (!response.ok())
    throw new Error(`POST ${path}: ${response.status()} ${await response.text()}`);
  return response.json();
}

const LANGUAGES = {
  English: {
    locale: "en-US",
    uploadPlugin: "Upload a plugin",
    permission: "Create its own content types",
    notice: (name: string) =>
      `The plugin ${name} is deactivated: this content is not published on the site.`,
    uninstall: "Uninstall",
    actionsFor: (name: string) => `More actions for ${name}`,
    deleteData: "Delete its data",
    kept: (slug: string) => `Its content is kept: 1 entry in ${slug}.`,
    cancel: "Cancel",
    settings: "Settings",
    settingsOf: "Settings of",
    save: "Save",
    moves: "1 published entry changes address. Its old address will redirect to the new one.",
    confirm: "Save and change the addresses",
  },
  Spanish: {
    locale: "es-ES",
    uploadPlugin: "Subir un plugin",
    permission: "Crea tipos de contenido propios",
    notice: (name: string) =>
      `El plugin ${name} está desactivado: este contenido no se publica en el sitio.`,
    uninstall: "Desinstalar",
    actionsFor: (name: string) => `Más acciones de ${name}`,
    deleteData: "Borrar sus datos",
    kept: (slug: string) => `Se conserva su contenido: 1 entrada en ${slug}.`,
    cancel: "Cancelar",
    settings: "Ajustes",
    settingsOf: "Ajustes de",
    save: "Guardar",
    moves: "1 entrada publicada cambia de dirección. Su dirección anterior redirigirá a la nueva.",
    confirm: "Guardar y cambiar las direcciones",
  },
} as const;

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(`in ${language}`, () => {
    test.use({ locale: words.locale, storageState: sessionFile("admin") });
    const suffix = words.locale.slice(0, 2);
    const name = `@e2e/shop-${suffix}`;
    const slug = `products-${suffix}`;
    const label = `Shop ${suffix}`;

    test("a plugin's content types: editable while it is deactivated, not published, and kept on uninstall", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: /^(Upload plugin|Subir plugin)$/ }).click();
      await page
        // The upload's file field, in either language.
        .getByLabel(/^(Upload a plugin|Subir un plugin)$/)
        .setInputFiles({
          name: "shop.zip",
          mimeType: "application/zip",
          buffer: Buffer.from(shopZip(name, label, slug)),
        });
      await page.getByRole("button", { name: /^(Upload|Subir)$/, exact: true }).click();
      const uploaded = page.getByRole("dialog");
      await expect(uploaded).toContainText(words.permission);
      await uploaded.getByRole("button", { name: /^(Install|Instalar)$/ }).click();
      await call(page, "/api/plugins/approve", { plugin: name });
      await call(page, "/api/plugins/activate", { plugin: name });
      const entry = (await call(page, `/api/collections/${slug}/entries`, {
        slug: "shirt",
        status: "published",
        values: { title: "Shirt" },
      })) as { id: string };
      expect((await page.request.get(`/${slug}/shirt`)).status()).toBe(200);

      await call(page, "/api/plugins/deactivate", { plugin: name, confirm: true });
      expect((await page.request.get(`/${slug}/shirt`)).status()).toBe(404);
      await page.goto(`/admin/content/${slug}/${entry.id}`);
      await expect(page.getByText(words.notice(name))).toBeVisible();

      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: words.actionsFor(label) }).click();
      await page.getByRole("menuitem", { name: words.uninstall }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(words.deleteData).check();
      await dialog.getByRole("button", { name: words.uninstall, exact: true }).click();
      await expect(dialog).toContainText(words.kept(slug));
      await dialog.getByRole("button", { name: words.cancel, exact: true }).click();
      expect(errors).toEqual([]);
    });

    test("a URL pattern that follows the plugin's setting moves its URLs after confirmation", async ({
      page,
    }) => {
      const store = `@e2e/store-${suffix}`;
      const storeLabel = `Store ${suffix}`;
      const items = `items-${suffix}`;
      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: /^(Upload plugin|Subir plugin)$/ }).click();
      await page
        .locator('input[type="file"]')
        .first()
        .setInputFiles({
          name: "store.zip",
          mimeType: "application/zip",
          buffer: Buffer.from(shopZip(store, storeLabel, items, `/tienda-${suffix}/:slug`)),
        });
      await page.getByRole("button", { name: /^(Upload|Subir)$/, exact: true }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^(Install|Instalar)$/ })
        .click();
      await call(page, "/api/plugins/approve", { plugin: store });
      await call(page, "/api/plugins/activate", { plugin: store });
      await call(page, `/api/collections/${items}/entries`, {
        slug: "lamp",
        status: "published",
        values: { title: "Lamp" },
      });
      expect((await page.request.get(`/tienda-${suffix}/lamp`)).status()).toBe(200);

      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: `${words.settings} ${storeLabel}` }).click();
      const dialog = page.getByRole("dialog", { name: `${words.settingsOf} ${storeLabel}` });
      await dialog.getByRole("textbox", { name: /^Permalink/ }).fill(`/store-${suffix}/:slug`);
      await dialog.getByRole("button", { name: words.save, exact: true }).click();
      await expect(dialog.getByRole("alert")).toHaveText(words.moves);
      // Nothing moved yet.
      expect((await page.request.get(`/tienda-${suffix}/lamp`)).status()).toBe(200);
      await dialog.getByRole("button", { name: words.confirm, exact: true }).click();
      await expect(dialog).toBeHidden();
      expect((await page.request.get(`/store-${suffix}/lamp`)).status()).toBe(200);
      const old = await page.request.get(`/tienda-${suffix}/lamp`, { maxRedirects: 0 });
      expect(old.status()).toBe(301);
      expect(old.headers()["location"]).toMatch(new RegExp(`/store-${suffix}/lamp$`));
    });
  });
}
