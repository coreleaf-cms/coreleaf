import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/** The pages tree (phase 2, task 5): move up and down, and "Move to…" another parent. */

test.use({ storageState: sessionFile("admin") });

async function createPage(page: Page, title: string, status?: string) {
  const response = await page.request.post("/api/collections/pages/entries", {
    headers: { origin: new URL(page.url()).origin },
    data: { values: { title }, ...(status !== undefined && { status }) },
  });
  expect(response.status()).toBe(201);
}

const order = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("link", { name: /^Tree / })
    .allTextContents();

test("reorders pages and moves them under another parent", async ({ page }) => {
  await page.goto("/admin/");
  for (const title of ["Tree A", "Tree B", "Tree C"]) await createPage(page, title);
  await createPage(page, "Tree D", "published");

  await page.goto("/admin/content/pages");
  await expect.poll(() => order(page)).toEqual(["Tree A", "Tree B", "Tree C", "Tree D"]);
  await page.getByRole("button", { name: "Move down: Tree A" }).click();
  await expect.poll(() => order(page)).toEqual(["Tree B", "Tree A", "Tree C", "Tree D"]);
  await page.getByRole("button", { name: "Move up: Tree D" }).click();
  await expect.poll(() => order(page)).toEqual(["Tree B", "Tree A", "Tree D", "Tree C"]);

  // A draft moves at once; a parent cannot move under its own child.
  await page.getByRole("button", { name: "Move to…: Tree C" }).click();
  const moveTo = page.getByRole("dialog", { name: "Move Tree C" });
  await moveTo.getByLabel("Parent").selectOption({ label: "Tree B" });
  await moveTo.getByRole("button", { name: "Move", exact: true }).click();
  const underB = page.getByRole("listitem").filter({ hasText: "Tree B" }).first();
  await expect(underB.getByRole("link", { name: "Tree C" })).toBeVisible();
  await page.getByRole("button", { name: "Move to…: Tree B" }).click();
  await expect(
    page.getByRole("dialog", { name: "Move Tree B" }).getByRole("option", { name: /Tree C/ }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).click();

  // A published page changes its address: the admin asks first.
  await page.getByRole("button", { name: "Move to…: Tree D" }).click();
  await page
    .getByRole("dialog", { name: "Move Tree D" })
    .getByLabel("Parent")
    .selectOption({ label: "Tree A" });
  await page
    .getByRole("dialog", { name: "Move Tree D" })
    .getByRole("button", { name: "Move", exact: true })
    .click();
  const confirm = page.getByRole("dialog", { name: "Change published addresses?" });
  await expect(confirm).toContainText("/tree-d");
  await expect(confirm).toContainText("/tree-a/tree-d");
  await confirm.getByRole("button", { name: "Move and change the addresses" }).click();
  const underA = page.getByRole("listitem").filter({ hasText: "Tree A" }).first();
  await expect(underA.getByRole("link", { name: "Tree D" })).toBeVisible();
});
