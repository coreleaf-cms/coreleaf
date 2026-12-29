import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

test.use({ storageState: sessionFile("admin") });

/** Collects what the admin's Content-Security-Policy blocks (ADR 0018). */
function watchPolicy(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  page.on("pageerror", (error) => violations.push(`page error: ${error.message}`));
  return violations;
}

test.describe.configure({ mode: "serial" });

test("the bundled pages plugin cannot be deactivated nor uninstalled: the site needs it", async ({
  page,
}) => {
  const violations = watchPolicy(page);
  await page.goto("/admin/plugins");
  const pages = page.getByRole("listitem", { name: /^Pages/ });
  await expect(pages).toContainText("Active");
  await expect(pages).toContainText("The site needs it: it cannot be deactivated or uninstalled.");
  await expect(pages.getByRole("button", { name: /^(Deactivate|More actions for) / })).toHaveCount(
    0,
  );
  // Posts can be: they are on by default.
  const posts = page.getByRole("listitem", { name: /^Posts/ });
  await expect(posts.getByRole("button", { name: "Deactivate Posts" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("installs, approves, activates, deactivates and uninstalls a plugin, deleting its data", async ({
  page,
}) => {
  const violations = watchPolicy(page);
  await page.goto("/admin/plugins");
  await expect(page.getByRole("heading", { name: "Plugins", level: 1 })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Install only plugins from sources you trust");
  const item = page.getByRole("listitem", { name: /Notes/ });
  await expect(item).toContainText("Not installed");
  await expect(item).toContainText("Read content: posts");
  await expect(item).toContainText("Keep data in its own tables");

  await page.getByRole("button", { name: "Install Notes" }).click();
  await expect(item).toContainText("Inactive");
  await expect(item).toContainText("Run scheduled jobs");
  await expect(item.getByText("Not approved")).toHaveCount(4);
  await page.getByRole("button", { name: "Approve permissions Notes" }).click();
  await expect(item.getByText("Not approved")).toHaveCount(0);

  await page.getByRole("button", { name: "Activate Notes" }).click();
  await expect(item).toContainText("Active");

  // Its job fails, so it is dead (ADR 0041): System shows it with its error, and retries it.
  await page.goto("/admin/settings/system");
  const jobs = page.getByRole("region", { name: "Plugins' scheduled jobs" });
  const dead = jobs
    .getByRole("listitem")
    .filter({ hasText: "@e2e/notes: remind, dead after 1 attempt" });
  await expect(dead).toContainText("Mail server offline", { timeout: 15_000 });
  await jobs.getByRole("button", { name: /^Retry:/ }).click();
  await expect(jobs.getByRole("status")).toHaveText("Queued again: it runs shortly.");
  await expect(jobs).toContainText("@e2e/notes: remind, waiting");
  await page.goto("/admin/plugins");
  await page.getByRole("button", { name: "Deactivate Notes" }).click();
  await expect(item).toContainText("Inactive");

  // Its settings (ADR 0039): a form generated from plugin.json, checked by the server.
  await page.getByRole("button", { name: "Settings Notes" }).click();
  const settings = page.getByRole("dialog", { name: "Settings of Notes" });
  await expect(settings.getByRole("textbox", { name: "Greeting(required)" })).toHaveValue("hello");
  await settings.getByRole("textbox", { name: /^Limit/ }).fill("0");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings.getByText("Use 1 or more.")).toBeVisible();
  await settings.getByRole("textbox", { name: /^Limit/ }).fill("5");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await expect(settings).toBeHidden();
  await page.getByRole("button", { name: "Settings Notes" }).click();
  await expect(settings.getByRole("textbox", { name: /^Limit/ })).toHaveValue("5");
  // A secret is entered, never shown.
  await expect(settings.getByLabel("API key")).toHaveAttribute("type", "password");
  await expect(settings).toContainText("Not set");
  await settings.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "More actions for Notes" }).click();
  await page.getByRole("menuitem", { name: "Uninstall" }).click();
  const dialog = page.getByRole("dialog", { name: "Uninstall Notes?" });
  await dialog.getByLabel("Delete its data").check();
  await dialog.getByRole("button", { name: "Uninstall" }).click();
  await expect(dialog).toContainText("cms_p_e2e_notes_notes: 1 row");
  await expect(dialog).toContainText("1 stored setting or secret");
  await expect(dialog).toContainText("1 queued job");
  await dialog.getByRole("button", { name: "Uninstall and delete the data" }).click();
  await expect(dialog).toBeHidden();
  await expect(item).toContainText("Uninstalled");

  // The copy taken before the deletion is in System, and can be deleted.
  await page.goto("/admin/settings/system");
  const copies = page.getByRole("region", { name: "Copies of plugin data" });
  await expect(copies).toContainText("@e2e/notes 1.0.0, before its data was deleted");
  // Other specs leave copies of their own plugins: only this one's is deleted here.
  await copies.getByRole("button", { name: /^Delete: @e2e\/notes 1\.0\.0/ }).click();
  await expect(copies).not.toContainText("@e2e/notes 1.0.0");
  // Its jobs are gone; the bundled plugins' own recurring ones stay.
  await expect(page.getByRole("region", { name: "Plugins' scheduled jobs" })).not.toContainText(
    "@e2e/notes",
  );
  expect(violations).toEqual([]);
});

test("the map plugin says what its permission reaches and what loading tiles shows a provider", async ({
  page,
}) => {
  await page.goto("/admin/plugins");
  const item = page.getByRole("listitem", { name: /^Map/ });
  await expect(item).toContainText(
    "Let visitors' browsers load images or data from the addresses you set in its settings: img-src tileUrl",
  );
  await page.getByRole("button", { name: "Settings Map" }).click();
  const settings = page.getByRole("dialog", { name: "Settings of Map" });
  await expect(settings.getByRole("textbox", { name: "Tile address" })).toHaveValue("");
  await expect(settings).toContainText(
    "Loading tiles shows each visitor's IP address to the provider",
  );
  await settings.getByRole("button", { name: "Cancel" }).click();
});

test.describe("in Spanish", () => {
  test.use({ locale: "es-ES" });

  test("the map plugin's permission and its warning, in Spanish", async ({ page }) => {
    await page.goto("/admin/plugins");
    const item = page.getByRole("listitem", { name: /^Mapa/ });
    await expect(item).toContainText(
      "Permitir que el navegador del visitante cargue imágenes o datos de las direcciones que pongas en sus ajustes: img-src tileUrl",
    );
    await page.getByRole("button", { name: "Ajustes Mapa" }).click();
    const settings = page.getByRole("dialog", { name: "Ajustes de Mapa" });
    await expect(settings.getByRole("textbox", { name: "Dirección de los mosaicos" })).toHaveValue(
      "",
    );
    await expect(settings).toContainText(
      "Cargar los mosaicos muestra al proveedor la dirección IP de cada visitante",
    );
  });

  test("shows the plugin, its permissions and the warning in Spanish", async ({ page }) => {
    await page.goto("/admin/plugins");
    await expect(page.getByRole("note")).toContainText(
      "Instala solo plugins de fuentes en las que confíes",
    );
    const item = page.getByRole("listitem", { name: /Notas/ });
    await expect(item).toContainText("Desinstalado");
    await expect(item).toContainText("Leer contenido: posts");
    await expect(item).toContainText("Guardar datos en sus propias tablas");
    await expect(item).toContainText("Notas breves.");
    await expect(item).toContainText("Ejecutar trabajos programados");
    await page.getByRole("button", { name: "Ajustes Notas" }).click();
    const settings = page.getByRole("dialog", { name: "Ajustes de Notas" });
    await expect(settings.getByRole("textbox", { name: "Saludo(obligatorio)" })).toHaveValue(
      "hello",
    );
    await expect(settings.getByLabel("Clave")).toHaveAttribute("type", "password");
  });
});
