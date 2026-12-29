import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/** A plugin's block in the editor (phase 4 step 2c, ADR 0036). */

test.use({ storageState: sessionFile("admin") });
test.describe.configure({ mode: "serial" });

const body = (page: Page) => page.getByRole("textbox", { name: "Body" });

async function plugin(page: Page, action: "Install" | "Activate" | "Deactivate") {
  await page.goto("/admin/plugins");
  await page.getByRole("button", { name: `${action} Callouts` }).click();
}

test("inserts a plugin's block with its form, keeps it locked while the plugin is deactivated", async ({
  page,
}) => {
  await plugin(page, "Install");
  await expect(page.getByRole("button", { name: "Activate Callouts" })).toBeVisible();
  await plugin(page, "Activate");
  await expect(page.getByRole("button", { name: "Deactivate Callouts" })).toBeVisible();

  const run = String(Date.now());
  await page.goto("/admin/content/posts/new");
  await page.getByLabel(/^Title/).fill(`Callout ${run}`);
  await body(page).click();
  await page.keyboard.type("Before");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/callout");
  await expect(page.getByRole("listbox", { name: "Insert a block" })).toBeVisible();
  await page.keyboard.press("Enter");

  // The form generated from its attrs: a link is checked before it is inserted.
  const dialog = page.getByRole("dialog", { name: "Callout" });
  await expect(dialog).toContainText("A short note that stands out.");
  await dialog.getByLabel("Text").fill("Read this first");
  await dialog.getByLabel("Link").fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "Insert" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Link").fill("/about");
  await dialog.getByRole("button", { name: "Insert" }).click();
  await expect(dialog).toBeHidden();
  const block = page.locator('[data-block="e2e-callout/callout"]');
  await expect(block).toContainText("Read this first");

  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/content\/posts\/[0-9a-f-]{36}$/);
  const url = page.url();

  // Edited again from the block.
  await page.reload();
  await page.locator('[data-block="e2e-callout/callout"]').click();
  await page.getByRole("button", { name: "Edit Callout" }).click();
  await expect(page.getByRole("dialog", { name: "Callout" }).getByLabel("Text")).toHaveValue(
    "Read this first",
  );
  await page.getByRole("button", { name: "Cancel" }).click();

  // Deactivated: kept, locked, and nothing to insert.
  await plugin(page, "Deactivate");
  const confirm = page.getByRole("dialog", { name: "Deactivate Callouts?" });
  await expect(confirm).toContainText("Its blocks are used in");
  await confirm.getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByRole("button", { name: "Activate Callouts" })).toBeVisible();
  await page.goto(url);
  const locked = page.locator('[data-block="e2e-callout/callout"]');
  await expect(locked).toContainText("Its plugin, Callouts, is deactivated");
  await locked.click();
  await expect(page.getByRole("button", { name: "Edit Callout" })).toHaveCount(0);
  await body(page).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/callout");
  await expect(page.getByRole("listbox", { name: "Insert a block" })).toContainText(
    "No block matches.",
  );

  // Active again: as it was.
  await plugin(page, "Activate");
  await page.goto(url);
  await expect(page.locator('[data-block="e2e-callout/callout"]')).toContainText("Read this first");
});
