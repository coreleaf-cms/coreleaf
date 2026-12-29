import { expect, test } from "@playwright/test";
import { sessionFile } from "./site.ts";
import { zipOf } from "./zip.ts";

// Uploads change the site's plugins: one language after the other.
test.describe.configure({ mode: "serial" });

/** A plugin whose server code imports what the server shares (ADR 0044): it only runs if they resolve. */
function pluginZip(name: string, version = "1.0.0", permissions: Record<string, unknown> = {}) {
  return zipOf({
    "package.json": JSON.stringify({ name, version, type: "module" }),
    "plugin.json": JSON.stringify({
      name,
      version,
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Uploaded log", translations: { es: "Registro subido" } },
      permissions: { tables: true, ...permissions },
      tables: { items: { columns: { id: { type: "uuid", notNull: true } }, primaryKey: ["id"] } },
    }),
    "dist/index.js": [
      'import { z } from "zod";',
      'import { h } from "preact";',
      'import { useState } from "preact/hooks";',
      "export default {",
      "  async activate(context) {",
      '    z.string().parse("loaded");',
      "    void h, useState;",
      '    await context.tables.insert("items", { id: crypto.randomUUID() });',
      "  },",
      "};",
    ].join("\n"),
  });
}

/** A Liquid theme (ADR 0058): its files, nothing to run. */
function themeZip(name: string) {
  return zipOf({
    "package.json": JSON.stringify({ name, version: "1.0.0" }),
    "theme.json": JSON.stringify({ engines: { cms: ">=0.0.0" } }),
    "templates/index.liquid": "<main></main>",
  });
}

const LANGUAGES = {
  English: {
    locale: "en-US",
    plugin: "Uploaded log",
    uploadPlugin: "Upload a plugin",
    uploadTheme: "Upload a theme",
    upload: "Upload",
    uploaded: (name: string) => `${name} 1.0.0 was uploaded`,
    nothingRan: "Nothing of it has run.",
    permission: "Keep data in its own tables",
    trust: "Install only plugins from sources you trust",
    install: "Install",
    approve: "Approve permissions",
    activate: "Activate",
    active: "Active",
    badge: "Uploaded",
    themeUploaded: (name: string) => `${name} 1.0.0 was uploaded. Nothing of it has run`,
    update: "Update to 1.1.0",
    updateTitle: (name: string) => `Update ${name} to 1.1.0?`,
    newPermission: "Read content: posts",
    confirmUpdate: "Update",
    restart: "A plugin or a theme changed version without a restart.",
    rollback: "Roll back to 1.0.0",
    actionsFor: "More actions for",
    rollbackTitle: (name: string) => `Roll back ${name} to 1.0.0?`,
    rollbackKeeps: "Its data stays as it is",
    confirmRollback: "Roll back",
  },
  Spanish: {
    locale: "es-ES",
    plugin: "Registro subido",
    uploadPlugin: "Subir un plugin",
    uploadTheme: "Subir un tema",
    upload: "Subir",
    uploaded: (name: string) => `Se subió ${name} 1.0.0`,
    nothingRan: "No se ha ejecutado nada de él.",
    permission: "Guardar datos en sus propias tablas",
    trust: "Instala solo plugins de fuentes en las que confíes",
    install: "Instalar",
    approve: "Aprobar permisos",
    activate: "Activar",
    active: "Activo",
    badge: "Subido",
    themeUploaded: (name: string) => `Se subió ${name} 1.0.0. No se ha ejecutado nada de él`,
    update: "Actualizar a 1.1.0",
    updateTitle: (name: string) => `¿Actualizar ${name} a 1.1.0?`,
    newPermission: "Leer contenido: posts",
    confirmUpdate: "Actualizar",
    restart: "Un plugin o un tema cambió de versión sin reiniciar.",
    rollback: "Volver a 1.0.0",
    actionsFor: "Más acciones de",
    rollbackTitle: (name: string) => `¿Volver ${name} a 1.0.0?`,
    rollbackKeeps: "Sus datos se quedan como están",
    confirmRollback: "Volver",
  },
} as const;

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(`in ${language}`, () => {
    // The admin's session; the admin speaks the browser's language.
    test.use({ locale: words.locale, storageState: sessionFile("admin") });
    const suffix = words.locale.slice(0, 2);

    test("uploads a plugin, says what it may do before installing it, and runs it with the server's shared imports", async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: /^(Upload plugin|Subir plugin)$/ }).click();
      await page.getByLabel(words.uploadPlugin).setInputFiles({
        name: "plugin.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(pluginZip(`@e2e/uploaded-${suffix}`)),
      });
      await page.getByRole("button", { name: words.upload, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: words.uploaded(words.plugin) });
      await expect(dialog).toContainText(words.nothingRan);
      await expect(dialog).toContainText(words.permission);
      await expect(dialog.getByRole("note")).toContainText(words.trust);
      await dialog.getByRole("button", { name: words.install, exact: true }).click();
      await expect(dialog).toBeHidden();

      const item = page.getByRole("listitem").filter({ hasText: `@e2e/uploaded-${suffix}` });
      await expect(item).toContainText(words.badge);
      await item.getByRole("button", { name: new RegExp(`^${words.approve}`) }).click();
      await item.getByRole("button", { name: new RegExp(`^${words.activate}`) }).click();
      // Its module imported zod and Preact by name from the data directory, and ran.
      await expect(item).toContainText(words.active);

      // A newer version, uploaded: the update says its new permission in words, and needs no restart.
      await page.getByRole("button", { name: /^(Upload plugin|Subir plugin)$/ }).click();
      await page.getByLabel(words.uploadPlugin).setInputFiles({
        name: "plugin-1.1.0.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(
          pluginZip(`@e2e/uploaded-${suffix}`, "1.1.0", {
            "content:read": { collections: ["posts"] },
          }),
        ),
      });
      await page.getByRole("button", { name: words.upload, exact: true }).click();
      await page
        .getByRole("dialog", { name: `${words.plugin} 1.1.0`, exact: false })
        .getByRole("button", { name: words.update })
        .click();
      const update = page.getByRole("dialog", { name: words.updateTitle(words.plugin) });
      await expect(update).toContainText(words.newPermission);
      await update.getByRole("button", { name: words.confirmUpdate, exact: true }).click();
      await expect(update).toBeHidden();
      await expect(item.getByRole("heading")).toContainText("1.1.0");
      await expect(item).toContainText(words.active);
      // Back to 1.0.0: its tables did not change, so its data stays as it is.
      await item.getByRole("button", { name: new RegExp(`^${words.actionsFor}`) }).click();
      await page.getByRole("menuitem", { name: words.rollback }).click();
      const back = page.getByRole("dialog", { name: words.rollbackTitle(words.plugin) });
      await expect(back).toContainText(words.rollbackKeeps);
      await back.getByRole("button", { name: words.confirmRollback, exact: true }).click();
      await expect(back).toBeHidden();
      await expect(item.getByRole("heading")).toContainText("1.0.0");
      await expect(item).toContainText(words.active);
      await page.goto("/admin/settings/system");
      await expect(page.getByText(words.restart).first()).toBeVisible();
      expect(errors).toEqual([]);
    });

    test("uploads a theme, listed to activate", async ({ page }) => {
      await page.goto("/admin/appearance/theme");
      await page.getByLabel(words.uploadTheme).setInputFiles({
        name: "theme.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(themeZip(`theme-uploaded-${suffix}`)),
      });
      await page.getByRole("button", { name: words.upload, exact: true }).click();
      await expect(page.getByRole("status")).toContainText(
        words.themeUploaded(`theme-uploaded-${suffix}`),
      );
      await expect(
        page.getByRole("listitem").filter({ hasText: `theme-uploaded-${suffix}` }),
      ).toContainText(words.badge);
    });
  });
}
