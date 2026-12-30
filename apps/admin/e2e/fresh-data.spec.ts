import { type Browser, expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * The editors open the current version (0.6.1): moving around the admin, never
 * reloading, an entry restored from the list opens restored, though the router
 * and the query cache had it from before, or had preloaded it on hover.
 */

const open = async (browser: Browser, path: string) => {
  const page = await (await browser.newContext({ storageState: sessionFile("admin") })).newPage();
  await page.goto(path);
  return page;
};

async function create(page: Page, title: string) {
  const response = await page.request.post("/api/collections/posts/entries", {
    headers: { origin: new URL(page.url()).origin },
    data: { values: { title } },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string };
}

const trashedNotice = (page: Page) => page.getByText("This entry is in the trash.");
const row = (page: Page, title: string) =>
  page.getByRole("table").getByRole("row").filter({ hasText: title });

/** Opens the entry from the list, trashes it in the editor, and restores it from the trash list. */
async function trashAndRestore(page: Page, title: string) {
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("button", { name: "Move to trash" })).toBeVisible();
  await expect(trashedNotice(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(trashedNotice(page)).toBeVisible();
  // Back to the list through the admin's own links, then its trash.
  await page.getByRole("link", { name: "Posts", exact: true }).first().click();
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  await row(page, title)
    .getByRole("button", { name: `Actions for “${title}”` })
    .click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(row(page, title)).toHaveCount(0);
  await page.getByRole("button", { name: "Back to the entries" }).click();
  await expect(row(page, title)).toBeVisible();
}

test.describe("the editors open the current version", () => {
  test("an entry restored from the list opens restored, without a reload", async ({ browser }) => {
    const page = await open(browser, "/admin/");
    const title = `Fresh soup ${Date.now().toString(36)}`;
    await create(page, title);
    await page.goto("/admin/content/posts");
    await trashAndRestore(page, title);
    await page.getByRole("link", { name: title }).click();
    await expect(page.getByRole("button", { name: "Move to trash" })).toBeVisible();
    await expect(trashedNotice(page)).toHaveCount(0);
  });

  test("the same when the row was hovered first, which preloads the entry", async ({ browser }) => {
    const page = await open(browser, "/admin/");
    const title = `Fresh bread ${Date.now().toString(36)}`;
    await create(page, title);
    await page.goto("/admin/content/posts");
    await trashAndRestore(page, title);
    await page.getByRole("link", { name: title }).hover();
    await page.waitForTimeout(500);
    await page.getByRole("link", { name: title }).click();
    await expect(page.getByRole("button", { name: "Move to trash" })).toBeVisible();
    await expect(trashedNotice(page)).toHaveCount(0);
  });

  test("keeps unsaved changes while the admin preloads around the editor", async ({ browser }) => {
    const page = await open(browser, "/admin/");
    const title = `Fresh salad ${Date.now().toString(36)}`;
    await create(page, title);
    await page.goto("/admin/content/posts");
    await page.getByRole("link", { name: title }).click();
    const field = page.getByLabel(/^Title/);
    await field.fill(`${title}, edited`);
    // Hovering the admin's links preloads their routes; the editor keeps what was typed.
    await page.getByRole("link", { name: "Posts", exact: true }).first().hover();
    await page.waitForTimeout(500);
    await expect(field).toHaveValue(`${title}, edited`);
  });

  /** Leaves through the admin's own link, changes the data meanwhile, and comes back with Back. */
  async function awayAndBack(page: Page, change: () => Promise<void>) {
    await page.getByRole("link", { name: "Posts", exact: true }).first().click();
    await expect(page.getByRole("table", { name: "Posts" })).toBeVisible();
    await change();
    await page.goBack();
  }

  const api = async (page: Page, method: string, path: string, data?: unknown) => {
    const response = await page.request.fetch(path, {
      method,
      headers: { origin: new URL(page.url()).origin },
      ...(data !== undefined && { data }),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as Record<string, unknown>;
  };

  test("a singleton changed elsewhere opens changed", async ({ browser }) => {
    const page = await open(browser, "/admin/");
    const slug = `fresh-${Date.now().toString(36)}`;
    const definition = {
      slug,
      label: "Fresh notes",
      fields: [{ name: "note", label: "Note", type: "text" }],
    };
    const planned = await api(page, "POST", "/api/schema/singletons?dryRun=true", definition);
    await api(
      page,
      "POST",
      `/api/schema/singletons?expectedPlanHash=${String(planned["planHash"])}`,
      definition,
    );
    await api(page, "PUT", `/api/singletons/${slug}`, { values: { note: "First" } });
    await page.goto(`/admin/singletons/${slug}`);
    const note = page.getByLabel(/^Note/);
    await expect(note).toHaveValue("First");
    await awayAndBack(page, async () => {
      await api(page, "PUT", `/api/singletons/${slug}`, { values: { note: "Second" } });
    });
    await expect(note).toHaveValue("Second");
  });

  test("a term renamed elsewhere shows renamed, and edits from its new name", async ({
    browser,
  }) => {
    const page = await open(browser, "/admin/");
    const run = Date.now().toString(36);
    const term = await api(page, "POST", "/api/taxonomies/categories/terms", {
      name: `Fresh ${run}`,
    });
    await page.goto("/admin/taxonomies/categories");
    await expect(page.getByRole("row", { name: `Fresh ${run}` })).toBeVisible();
    await awayAndBack(page, async () => {
      await api(page, "PATCH", `/api/taxonomies/categories/terms/${String(term["id"])}`, {
        name: `Renamed ${run}`,
      });
    });
    await expect(page.getByRole("row", { name: `Renamed ${run}` })).toBeVisible();
    await page.getByRole("button", { name: `Actions for “Renamed ${run}”` }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(
      page.getByRole("dialog", { name: `Edit Renamed ${run}` }).getByLabel(/^Name/),
    ).toHaveValue(`Renamed ${run}`);
  });

  test("a user renamed elsewhere opens renamed", async ({ browser }) => {
    const page = await open(browser, "/admin/");
    const run = Date.now().toString(36);
    const user = await api(page, "POST", "/api/users", {
      name: `Fresh ${run}`,
      email: `fresh-${run}@example.com`,
      role: "member",
      password: `a-fresh-password-${run}`,
    });
    await page.goto("/admin/users");
    await page.getByRole("link", { name: `Fresh ${run}` }).click();
    const sheet = page.getByRole("dialog", { name: `Fresh ${run}` });
    await expect(sheet.getByLabel("Name")).toHaveValue(`Fresh ${run}`);
    // Closed, renamed meanwhile, and opened again from the list: the panel was visited.
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await api(page, "PATCH", `/api/users/${String(user["id"])}`, { name: `Renamed ${run}` });
    await page.getByRole("link", { name: `Fresh ${run}` }).click();
    await expect(page.getByRole("dialog").getByLabel("Name")).toHaveValue(`Renamed ${run}`);
  });
});
