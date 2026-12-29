import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { sessionFile } from "./site.ts";

/**
 * Terms (phase 2, task 8): a taxonomy's terms as a tree, created, changed and
 * deleted from the admin; deleting a term in use says what loses it first.
 */

interface Term {
  id: string;
  name: string;
  parent: string | null;
}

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

const termNamed = async (page: Page, name: string) =>
  (
    await call<{ items: Term[] }>(page, "GET", "/api/taxonomies/categories/terms?limit=100")
  ).items.find((term) => term.name === name);

/** Opens a row's "…" menu and picks an action. */
async function rowAction(page: Page, name: string, action: string) {
  await page.getByRole("button", { name: `Actions for “${name}”` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

const indent = (page: Page, name: string) =>
  page.getByRole("row", { name, exact: true }).getByRole("cell").first().locator("> div");

test.describe("terms", () => {
  test.use({ storageState: sessionFile("admin") });

  test("a tree of categories: add, change and delete a term in use", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const run = Date.now().toString(36);
    const bread = `Pan ${run}`;
    const sourdough = `Masa madre ${run}`;

    await page.goto("/admin/content");
    await page.getByRole("link", { name: "Categories" }).last().click();
    await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();

    // A new term, in a dialog.
    const add = async (name: string, parent?: string) => {
      await page.getByRole("button", { name: "New Category" }).click();
      const dialog = page.getByRole("dialog", { name: "New Category" });
      await dialog.getByLabel("Name").fill(name);
      if (parent !== undefined) await dialog.getByLabel("Parent").selectOption({ label: parent });
      await dialog.getByRole("button", { name: "Add" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("row", { name, exact: true })).toBeVisible();
    };
    await add(bread);
    await add(sourdough, bread);
    // The child comes right after its parent, indented.
    await expect(
      page.getByRole("row", { name: bread, exact: true }).locator("+ tr"),
    ).toHaveAttribute("aria-label", sourdough);
    await expect(indent(page, sourdough)).toHaveAttribute("style", /padding-left: 1\.5rem/);

    // A term cannot go under itself or under its children.
    await rowAction(page, bread, "Edit");
    const editBread = page.getByRole("dialog", { name: `Edit ${bread}` });
    await expect(
      editBread.getByLabel("Parent").locator("option", { hasText: sourdough }),
    ).toHaveCount(0);
    await editBread.getByRole("button", { name: "Cancel" }).click();
    await expect(editBread).toHaveCount(0);

    // Changed in a panel; unsaved changes ask before closing.
    const fine = `${sourdough} fina`;
    await rowAction(page, sourdough, "Edit");
    const edit = page.getByRole("dialog", { name: `Edit ${sourdough}` });
    await edit.getByLabel("Name").fill(fine);
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "Discard your changes?" });
    await discard.getByRole("button", { name: "Cancel" }).click();
    await expect(edit.getByLabel("Name")).toHaveValue(fine);
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("row", { name: fine, exact: true })).toBeVisible();

    // A post uses it: deleting says so, and the post loses it.
    const term = await termNamed(page, fine);
    if (term === undefined) throw new Error("The term was not created");
    const post = await call<{ id: string }>(page, "POST", "/api/collections/posts/entries", {
      values: { title: `Hogaza ${run}` },
      terms: { categories: [term.id] },
    });
    await rowAction(page, fine, "Delete");
    const dialog = page.getByRole("alertdialog", { name: `Delete ${fine}?` });
    await expect(dialog).toContainText("1 entry uses it and will lose it.");
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("row", { name: fine, exact: true })).toHaveCount(0);
    const stored = await call<{ terms: Record<string, string[]> }>(
      page,
      "GET",
      `/api/collections/posts/entries/${post.id}`,
    );
    expect(stored.terms["categories"] ?? []).toEqual([]);

    // The search, kept in the URL, among the terms loaded.
    const rye = `Centeno ${run}`;
    await add(rye, bread);
    await page.getByLabel("Search Categories").fill(rye);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(new RegExp(`\\?q=Centeno\\+${run}$`));
    await expect(page.getByRole("table", { name: "Categories" }).getByRole("row")).toHaveCount(2);
    await page.getByLabel("Search Categories").fill("");
    await page.getByRole("button", { name: "Search" }).click();

    // Deleting a parent moves its terms up.
    await rowAction(page, bread, "Delete");
    const parentDialog = page.getByRole("alertdialog", { name: `Delete ${bread}?` });
    await expect(parentDialog).toContainText("No entry uses it. Its terms move up to its parent.");
    await parentDialog.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("row", { name: bread, exact: true })).toHaveCount(0);
    await expect(indent(page, rye)).toHaveAttribute("style", /padding-left: 0rem/);
    expect((await termNamed(page, rye))?.parent).toBeNull();
    expect(errors).toEqual([]);
  });

  test("the taxonomy is edited in Structure, from the header's menu; accessible in both themes", async ({
    page,
  }) => {
    const violations = await watchPolicy(page);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/admin/taxonomies/categories");
      await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();
      expect(await seriousViolations(page), scheme).toEqual([]);
    }
    expect(await violations()).toEqual([]);
    await page.getByRole("button", { name: "More actions for Categories" }).click();
    await page.getByRole("menuitem", { name: "Edit taxonomy" }).click();
    await expect(page).toHaveURL(/\/admin\/structure\/taxonomies\/categories$/);
  });
});

test.describe("without terms:manage", () => {
  test.use({ storageState: sessionFile("contributor") });

  test("a contributor sees the terms but cannot change them", async ({ page }) => {
    await page.goto("/admin/content");
    await expect(page.getByRole("heading", { name: "Taxonomies" })).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", {
        name: "Categories",
      }),
    ).toHaveCount(0);
    await page.goto("/admin/taxonomies/categories");
    await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "New Category" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^More actions for/ })).toHaveCount(0);
  });
});
