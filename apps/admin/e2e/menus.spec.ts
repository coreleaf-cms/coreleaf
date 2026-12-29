import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN, EDITOR, sessionFile } from "./site.ts";

/**
 * Menus (phase 3, task 3; ADR 0031): an editor, who manages menus but not the
 * theme, builds a menu with an entry, a term and a custom URL, nests an item,
 * and assigns the menu to the base theme's header.
 */

async function call<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, {
    method,
    headers: { origin },
    ...(data !== undefined && { data }),
  });
  if (!response.ok())
    throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
  return (await response.json()) as T;
}

interface Menu {
  id: string;
  name: string;
  items: { id: string; parent: string | null; label: string; target: { kind: string } }[];
}

const TEMPORARY = "chosen by the admin";

// The admin creates the editor, who signs in once and saves the session for the tests.
test.beforeAll(async ({ browser }) => {
  // Not the editor's session the tests use: it does not exist yet.
  const signedOut = { storageState: { cookies: [], origins: [] } };
  const admin = await browser.newPage(signedOut);
  await admin.goto("/admin/sign-in");
  await admin.getByLabel("Email").fill(ADMIN.email);
  await admin.getByLabel("Password").fill(ADMIN.password);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await expect(admin).toHaveURL(/\/admin\/$/);
  await call(admin, "POST", "/api/users", { ...EDITOR, password: TEMPORARY, role: "editor" });
  await admin.close();

  const editor = await browser.newPage(signedOut);
  await editor.goto("/admin/sign-in");
  await editor.getByLabel("Email").fill(EDITOR.email);
  await editor.getByLabel("Password").fill(TEMPORARY);
  await editor.getByRole("button", { name: "Sign in" }).click();
  await editor.getByLabel("Current password").fill(TEMPORARY);
  await editor.getByLabel("New password", { exact: true }).fill(EDITOR.password);
  await editor.getByLabel("Repeat the new password").fill(EDITOR.password);
  await editor.getByRole("button", { name: "Change password" }).click();
  await expect(editor).toHaveURL(/\/admin\/$/);
  await editor.context().storageState({ path: sessionFile("editor") });
  await editor.close();
});

test.describe("menus", () => {
  test.use({ storageState: sessionFile("editor") });

  /** A published page and a tag, made through the API: the test is about menus. */
  async function content(page: Page, run: string) {
    await page.goto("/admin/");
    const entry = await call<{ id: string }>(page, "POST", "/api/collections/pages/entries", {
      values: { title: `About ${run}` },
      status: "published",
    });
    const term = await call<{ id: string }>(page, "POST", "/api/taxonomies/tags/terms", {
      name: `News ${run}`,
    });
    return { entry: entry.id, term: term.id };
  }

  async function menuNamed(page: Page, name: string): Promise<Menu> {
    const { menus } = await call<{ menus: { id: string; name: string }[] }>(
      page,
      "GET",
      "/api/menus",
    );
    const found = menus.find((menu) => menu.name === name);
    if (found === undefined) throw new Error(`No menu named ${name}`);
    return call<Menu>(page, "GET", `/api/menus/${found.id}`);
  }

  test("an editor builds a menu with an entry, a term and a custom URL, and assigns it to the header", async ({
    page,
  }) => {
    const run = String(Date.now());
    const ids = await content(page, run);

    // Menus is a screen of the sidebar's Manage group; the editor has no Appearance,
    // and Menus' URL before the redesign still leads to it.
    await page.goto("/admin/appearance/menus");
    await expect(page).toHaveURL(/\/admin\/menus$/);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Menus" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Appearance" })).toHaveCount(0);
    await page.goto("/admin/appearance");
    await expect(page).toHaveURL(/\/admin\/$/);
    await page.goto("/admin/menus");

    // A new menu is named in a dialog, and opens its own page: Menus › its name.
    await page.getByRole("button", { name: "New menu" }).click();
    const create = page.getByRole("dialog", { name: "New menu" });
    await create.getByLabel("Name").fill(`Main ${run}`);
    await create.getByRole("button", { name: "Create menu" }).click();
    await expect(page).toHaveURL(/\/admin\/menus\/[^/]+$/);
    await expect(page.getByRole("heading", { name: `Main ${run}`, level: 1 })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Menus" }),
    ).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(`Main ${run}`);

    // An entry, found with the search box.
    await page.getByLabel("Collection").selectOption({ label: "Pages" });
    await page.getByLabel("Search entries").fill(`About ${run}`);
    await page.getByRole("button", { name: `Add About ${run}` }).click();

    // A term.
    await page.getByRole("radio", { name: "Term" }).check();
    await page.getByLabel("Taxonomy").selectOption({ label: "Tags" });
    await page.getByLabel("Search terms").fill(`News ${run}`);
    await page.getByRole("button", { name: `Add News ${run}` }).click();

    // A custom URL: `javascript:` is refused before it reaches the menu.
    await page.getByRole("radio", { name: "Custom link" }).check();
    const add = page.getByRole("group", { name: "Add an item" });
    await add.getByLabel("Label").fill("Shop");
    await add.getByLabel("URL").fill("javascript:alert(1)");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(add.getByText("A link has an address that is not allowed.")).toBeVisible();
    await add.getByLabel("URL").fill("https://example.com/shop");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("button", { name: "Remove Shop" })).toBeVisible();

    // The term goes under the entry; the focus stays on the moved item.
    await page.getByRole("button", { name: `Move News ${run} under About ${run}` }).click();
    await expect(
      page.getByRole("button", { name: `Move News ${run} out of About ${run}` }),
    ).toBeFocused();

    // Shop goes first: at the top, the focus moves to its other button.
    await page.getByRole("button", { name: "Move up: Shop" }).click();
    await expect(page.getByRole("button", { name: "Move down: Shop" })).toBeFocused();

    await page.getByRole("button", { name: "Save menu" }).click();
    await expect(page.getByText("Menu saved.")).toBeVisible();

    // The header of the base theme, from the list, which shows where each menu is.
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Menus" })
      .click();
    await page.getByLabel("Header").selectOption({ label: `Main ${run}` });
    await page.getByRole("button", { name: "Save locations" }).click();
    await expect(page.getByText("Locations saved.")).toBeVisible();
    const row = page
      .getByRole("table", { name: "Menus" })
      .getByRole("row")
      .filter({ hasText: `Main ${run}` });
    await expect(row).toContainText("3 items");
    await expect(row.getByRole("cell").nth(1)).toHaveText("header");
    await row.getByRole("link", { name: `Main ${run}` }).click();
    await expect(page.getByText("Shown in: header.")).toBeVisible();

    const menu = await menuNamed(page, `Main ${run}`);
    const [shop, about, news] = menu.items;
    expect(menu.items.map((item) => item.target.kind)).toEqual(["url", "entry", "term"]);
    expect(shop).toMatchObject({ label: "Shop", parent: null });
    expect(about).toMatchObject({ target: { kind: "entry", entryId: ids.entry }, parent: null });
    expect(news).toMatchObject({ target: { kind: "term", termId: ids.term }, parent: about?.id });
    const locations = await call<{ assignments: { location: string; menuId: string }[] }>(
      page,
      "GET",
      "/api/menu-locations",
    );
    expect(locations.assignments).toContainEqual({ location: "header", menuId: menu.id });

    // An entry moved to the trash shows as hidden, with its reason.
    await call(page, "POST", `/api/collections/pages/entries/${ids.entry}/trash`);
    await page.reload();
    await expect(page.getByText("Hidden in the trash")).toBeVisible();
    await expect(page.getByText("Hidden the item above it is hidden")).toBeVisible();
  });

  test("a menu is deleted from its row, asked first; the list and a menu's page are accessible", async ({
    page,
  }) => {
    await page.goto("/admin/menus");
    const run = String(Date.now());
    const menu = await call<{ id: string }>(page, "POST", "/api/menus", { name: `Old ${run}` });
    const violations = await watchPolicy(page);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/admin/menus");
      await expect(page.getByRole("table", { name: "Menus" })).toBeVisible();
      expect(await seriousViolations(page), `the list, ${scheme}`).toEqual([]);
      await page.goto(`/admin/menus/${menu.id}`);
      await expect(page.getByRole("heading", { name: `Old ${run}`, level: 1 })).toBeVisible();
      expect(await seriousViolations(page), `the menu, ${scheme}`).toEqual([]);
    }
    expect(await violations()).toEqual([]);

    await page.goto("/admin/menus");
    const actions = page.getByRole("button", { name: `Actions for “Old ${run}”` });
    await actions.click();
    await page.getByRole("menuitem", { name: "Delete menu" }).click();
    const confirm = page.getByRole("alertdialog", { name: `Delete Old ${run}?` });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(actions).toBeFocused();
    await actions.click();
    await page.getByRole("menuitem", { name: "Delete menu" }).click();
    await confirm.getByRole("button", { name: "Delete menu" }).click();
    await expect(page.getByRole("link", { name: `Old ${run}` })).toHaveCount(0);
  });

  test.describe("in a Spanish browser", () => {
    test.use({ locale: "es-ES" });

    test("an editor builds a menu and assigns it to the footer", async ({ page }) => {
      const run = String(Date.now());
      await content(page, run);
      await page.goto("/admin/menus");
      await page.getByRole("button", { name: "Nuevo menú" }).click();
      const create = page.getByRole("dialog", { name: "Nuevo menú" });
      await create.getByLabel("Nombre").fill(`Pie ${run}`);
      await create.getByRole("button", { name: "Crear menú" }).click();
      // Its editor first: an item added before it opens would be lost.
      await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(`Pie ${run}`);
      await page.getByLabel("Colección").selectOption({ label: "Pages" });
      await page.getByLabel("Buscar entradas").fill(`About ${run}`);
      await page.getByRole("button", { name: `Añadir About ${run}` }).click();
      await page.getByRole("radio", { name: "Enlace personalizado" }).check();
      const add = page.getByRole("group", { name: "Añadir un elemento" });
      await add.getByLabel("Etiqueta").fill("Contacto");
      await add.getByLabel("URL").fill("mailto:hola@example.com");
      await add.getByRole("button", { name: "Añadir", exact: true }).click();
      await page.getByRole("button", { name: "Guardar menú" }).click();
      await expect(page.getByText("Menú guardado.")).toBeVisible();
      // The base theme's footer, by its Spanish label in theme.json, from the list.
      await page.goto("/admin/menus");
      await page.getByLabel("Pie", { exact: true }).selectOption({ label: `Pie ${run}` });
      await page.getByRole("button", { name: "Guardar ubicaciones" }).click();
      await expect(page.getByText("Ubicaciones guardadas.")).toBeVisible();
      const menu = await menuNamed(page, `Pie ${run}`);
      expect(menu.items.map((item) => item.label)).toEqual(["", "Contacto"]);
    });
  });
});
