import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";
import { zipOf } from "./zip.ts";

// Installing and uninstalling plugins changes the site: one language after the other.
test.describe.configure({ mode: "serial" });

/** A plugin with a table, which its activation fills with one row. */
function notesZip(name: string, label: string) {
  return zipOf({
    "package.json": JSON.stringify({ name, version: "1.0.0", type: "module" }),
    "plugin.json": JSON.stringify({
      name,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label },
      permissions: { tables: true },
      tables: { items: { columns: { id: { type: "uuid", notNull: true } }, primaryKey: ["id"] } },
    }),
    "dist/index.js": [
      "export default {",
      "  async activate(context) {",
      '    await context.tables.insert("items", { id: crypto.randomUUID() });',
      "  },",
      "};",
    ].join("\n"),
  });
}

async function call(page: Page, path: string, data: unknown): Promise<void> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, { method: "POST", headers: { origin }, data });
  if (!response.ok())
    throw new Error(`POST ${path}: ${response.status()} ${await response.text()}`);
}

const LANGUAGES = {
  English: {
    locale: "en-US",
    uploadPlugin: "Upload a plugin",
    upload: "Upload",
    install: "Install",
    title: (label: string) => `Restore the data of ${label}?`,
    rows: (table: string) => `${table}: 1 row`,
    notCopied: "Only its tables were copied",
    later: "Not now",
    restore: "Restore",
    restoreData: "Restore its data",
  },
  Spanish: {
    locale: "es-ES",
    uploadPlugin: "Subir un plugin",
    upload: "Subir",
    install: "Instalar",
    title: (label: string) => `¿Restaurar los datos de ${label}?`,
    rows: (table: string) => `${table}: 1 fila`,
    notCopied: "Solo se copiaron sus tablas",
    later: "Ahora no",
    restore: "Restaurar",
    restoreData: "Restaurar sus datos",
  },
} as const;

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(`in ${language}`, () => {
    test.use({ locale: words.locale, storageState: sessionFile("admin") });
    const suffix = words.locale.slice(0, 2);
    const name = `@e2e/kept-${suffix}`;
    const label = `Kept ${suffix}`;
    const table = `cms_p_e2e_kept_${suffix}_items`;

    test("installing a plugin whose data was deleted offers the copy, and restores it", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: /^(Upload plugin|Subir plugin)$/ }).click();
      await page.getByLabel(words.uploadPlugin).setInputFiles({
        name: "kept.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(notesZip(name, label)),
      });
      await page.getByRole("button", { name: words.upload, exact: true }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: words.install, exact: true })
        .click();
      await call(page, "/api/plugins/approve", { plugin: name });
      await call(page, "/api/plugins/activate", { plugin: name });
      await call(page, "/api/plugins/deactivate", { plugin: name, confirm: true });
      await call(page, "/api/plugins/uninstall", { plugin: name, deleteData: true, confirm: true });

      await page.reload();
      await page.getByRole("button", { name: `${words.install} ${label}` }).click();
      const offer = page.getByRole("dialog", { name: words.title(label) });
      await expect(offer).toContainText(words.rows(table));
      await expect(offer.getByRole("note")).toContainText(words.notCopied);
      // Not now: the offer stays on the plugin.
      await offer.getByRole("button", { name: words.later, exact: true }).click();
      await expect(offer).toBeHidden();
      await page.getByRole("button", { name: `${words.restoreData} ${label}` }).click();
      await page
        .getByRole("dialog", { name: words.title(label) })
        .getByRole("button", { name: words.restore, exact: true })
        .click();
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(
        page.getByRole("button", { name: `${words.restoreData} ${label}` }),
      ).toBeHidden();
      expect(errors).toEqual([]);
    });
  });
}
