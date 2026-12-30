import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * Entries of a sortable collection ordered by hand: dragged by their handle
 * with the pointer and with the keyboard, moved from each row's menu, and,
 * past the limit, only from the menu, across pages.
 */

test.use({ storageState: sessionFile("admin") });

const origin = (page: Page) => ({ origin: new URL(page.url()).origin });

async function defineSortable(page: Page, slug: string, plural: string) {
  const definition = {
    slug,
    labels: { singular: plural.slice(0, -1), plural },
    fields: [{ name: "title", label: "Title", type: "text", required: true }],
    supports: { sortable: true },
  };
  const dry = await page.request.post("/api/schema/collections?dryRun=true", {
    data: definition,
    headers: origin(page),
  });
  expect(dry.ok(), await dry.text()).toBe(true);
  const { planHash } = (await dry.json()) as { planHash: string };
  const applied = await page.request.post(`/api/schema/collections?expectedPlanHash=${planHash}`, {
    data: definition,
    headers: origin(page),
  });
  expect(applied.status(), await applied.text()).toBe(201);
}

async function create(page: Page, collection: string, title: string) {
  const response = await page.request.post(`/api/collections/${collection}/entries`, {
    headers: origin(page),
    data: { values: { title } },
  });
  expect(response.status(), await response.text()).toBe(201);
}

/** The titles as the API orders them by hand. */
async function apiOrder(page: Page, collection: string, limit = 100, offset = 0) {
  const response = await page.request.get(
    `/api/collections/${collection}/entries?orderBy=position&direction=asc&limit=${limit}&offset=${offset}`,
  );
  const { items } = (await response.json()) as { items: { values: { title: string } }[] };
  return items.map((item) => item.values.title);
}

const shown = (page: Page, plural: string) =>
  page.getByRole("table", { name: plural }).getByRole("link").allTextContents();

test("drags entries by hand, with the pointer and the keyboard, and moves them from the menu", async ({
  page,
}) => {
  await page.goto("/admin/");
  const run = Date.now().toString(36);
  const slug = `steps-${run}`;
  await defineSortable(page, slug, "Steps");
  for (const title of ["Step A", "Step B", "Step C", "Step D"]) await create(page, slug, title);

  await page.goto(`/admin/content/${slug}`);
  // A sortable collection opens in its manual order: new entries last.
  await expect(page.getByLabel("Sort by")).toHaveValue("manual");
  await expect.poll(() => shown(page, "Steps")).toEqual(["Step A", "Step B", "Step C", "Step D"]);

  // The pointer: Step D's handle dropped above Step B.
  const handle = page.getByRole("button", { name: "Reorder Step D" });
  const target = await page.getByRole("row", { name: /Step B/ }).boundingBox();
  if (target === null) throw new Error("No row for Step B");
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(target.x + 20, target.y + 4, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => shown(page, "Steps")).toEqual(["Step A", "Step D", "Step B", "Step C"]);
  await expect.poll(() => apiOrder(page, slug)).toEqual(["Step A", "Step D", "Step B", "Step C"]);

  // The keyboard: Space picks Step A up, two steps down, Space drops it; the handle keeps the focus.
  const handleA = page.getByRole("button", { name: "Reorder Step A" });
  // The handles wait while a move is saved.
  await expect(handleA).toBeEnabled();
  await handleA.focus();
  await page.keyboard.press("Space");
  await expect(handleA).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(() => apiOrder(page, slug)).toEqual(["Step D", "Step B", "Step A", "Step C"]);
  await expect(handleA).toBeFocused();
  // Escape puts it back.
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect.poll(() => shown(page, "Steps")).toEqual(["Step D", "Step B", "Step A", "Step C"]);

  // The row's menu: Move up, then Move to position.
  await page.getByRole("button", { name: "Actions for “Step C”" }).click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => apiOrder(page, slug)).toEqual(["Step D", "Step B", "Step C", "Step A"]);
  await page.getByRole("button", { name: "Actions for “Step A”" }).click();
  await page.getByRole("menuitem", { name: "Move to position…" }).click();
  const dialog = page.getByRole("dialog", { name: "Move Step A" });
  await dialog.getByLabel("Position").fill("1");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => apiOrder(page, slug)).toEqual(["Step A", "Step D", "Step B", "Step C"]);
  await expect.poll(() => shown(page, "Steps")).toEqual(["Step A", "Step D", "Step B", "Step C"]);

  // Filtered, the order shows but does not change.
  await page.getByLabel("Search Steps").fill("Step");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("The list is filtered")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Reorder / })).toHaveCount(0);
  await page.getByRole("button", { name: "Actions for “Step D”" }).click();
  await expect(page.getByRole("menuitem", { name: "Move up" })).toHaveCount(0);
});

test("past the limit, moves from the menu across pages", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/admin/");
  const run = Date.now().toString(36);
  const slug = `rows-${run}`;
  await defineSortable(page, slug, "Rows");
  for (let i = 1; i <= 201; i++) await create(page, slug, `Row ${String(i).padStart(3, "0")}`);

  await page.goto(`/admin/content/${slug}`);
  await expect(page.getByText("201 entries: too many to drag")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Reorder / })).toHaveCount(0);
  await expect.poll(async () => (await shown(page, "Rows")).length).toBe(20);

  // The first row of page 2 moves up onto page 1, by its neighbour there.
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Actions for “Row 021”" }).click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => apiOrder(page, slug, 3, 18)).toEqual(["Row 019", "Row 021", "Row 020"]);

  // And to a position on another page.
  await page.getByRole("button", { name: "Actions for “Row 022”" }).click();
  await page.getByRole("menuitem", { name: "Move to position…" }).click();
  const dialog = page.getByRole("dialog", { name: "Move Row 022" });
  await dialog.getByLabel("Position").fill("201");
  await dialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect.poll(() => apiOrder(page, slug, 2, 199)).toEqual(["Row 201", "Row 022"]);
});

test("drags pages among their siblings in the tree", async ({ page }) => {
  await page.goto("/admin/");
  const run = Date.now().toString(36);
  const titles = ["Drag A", "Drag B", "Drag C"].map((title) => `${title} ${run}`);
  for (const title of titles) {
    const response = await page.request.post("/api/collections/pages/entries", {
      headers: origin(page),
      data: { values: { title } },
    });
    expect(response.status()).toBe(201);
  }
  await page.goto("/admin/content/pages");
  const order = async () =>
    (await page.getByRole("main").getByRole("link").allTextContents()).filter((text) =>
      text.endsWith(run),
    );
  await expect.poll(order).toEqual(titles);

  const [a, b, c] = titles as [string, string, string];
  const handle = page.getByRole("button", { name: `Reorder ${c}` });
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  await expect.poll(order).toEqual([c, a, b]);
  await page.reload();
  await expect.poll(order).toEqual([c, a, b]);
});
