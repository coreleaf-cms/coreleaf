import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/** The preview of an entry (phase 3 task 7, ADR 0027). */
test.use({ storageState: sessionFile("admin") });

const field = (page: Page, label: string) => page.getByLabel(new RegExp(`^${label}`));
const status = (page: Page) => page.getByRole("region", { name: "Status" });

test("previews unsaved values in a named tab, only once the entry is saved", async ({
  page,
  context,
}) => {
  await page.goto("/admin/content/posts/new");
  const button = status(page).getByRole("button", { name: "Preview" });
  await expect(button).toBeDisabled();
  await expect(status(page).getByText("Save the draft to preview")).toBeVisible();

  await field(page, "Title").fill("Preview me");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);
  await expect(button).toBeEnabled();

  // Not saved: the preview shows it, the entry keeps its saved title.
  await field(page, "Title").fill("Preview me, changed");
  const opened = context.waitForEvent("page");
  await button.click();
  const tab = await opened;
  await tab.waitForLoadState();
  await expect(tab.getByRole("status")).toContainText("Preview — unpublished changes");
  await expect(tab.getByRole("heading", { name: "Preview me, changed" })).toBeVisible();
  expect(await tab.evaluate(() => window.name)).toBe("cms-preview");

  // The second preview reuses the tab.
  await field(page, "Title").fill("Preview me, again");
  await button.click();
  await expect(tab.getByRole("heading", { name: "Preview me, again" })).toBeVisible();
  expect(context.pages()).toHaveLength(2);

  // Its button closes the tab the admin opened.
  // The tab can close before the click returns: that error is the expected outcome.
  const closed = tab.waitForEvent("close");
  await tab
    .getByRole("button", { name: "Close tab" })
    .click()
    .catch((error: unknown) => {
      if (!tab.isClosed()) throw error;
    });
  await closed;
  expect(tab.isClosed()).toBe(true);
});

test("offers no preview for a collection without public pages", async ({ page }) => {
  const definition = {
    slug: "notes",
    labels: { singular: "Note", plural: "Notes" },
    fields: [{ name: "title", label: "Title", type: "text" }],
    routing: false,
  };
  await page.goto("/admin/");
  const origin = { origin: new URL(page.url()).origin };
  const dry = await page.request.post("/api/schema/collections?dryRun=true", {
    data: definition,
    headers: origin,
  });
  expect(dry.ok()).toBe(true);
  const { planHash } = (await dry.json()) as { planHash: string };
  const applied = await page.request.post(`/api/schema/collections?expectedPlanHash=${planHash}`, {
    data: definition,
    headers: origin,
  });
  expect(applied.status()).toBe(201);

  await page.goto("/admin/content/notes/new");
  await field(page, "Title").fill("Inner");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/content\/notes\/(?!new$)[^/]+$/);
  await expect(
    page.getByRole("main").getByRole("button", { name: "Save draft", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview" })).toHaveCount(0);
});
