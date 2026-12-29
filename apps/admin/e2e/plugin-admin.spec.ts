import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { sessionFile } from "./site.ts";

/** Collects what the admin's Content-Security-Policy blocks, and page errors. */
function watchPolicy(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  page.on("pageerror", (error) => violations.push(`page error: ${error.message}`));
  return violations;
}

test.describe.configure({ mode: "serial" });
test.use({ storageState: sessionFile("admin") });

test("a plugin's admin page: installed with the warning, linked, rendered with the admin's React, in English and Spanish", async ({
  page,
  browser,
}) => {
  const violations = watchPolicy(page);
  await page.goto("/admin/plugins");
  await expect(page.getByRole("note")).toContainText(
    "Its admin code runs in your browser with your administrator's session.",
  );
  const item = page.getByRole("listitem", { name: /Reports/ });
  await page.getByRole("button", { name: "Install Reports" }).click();
  await expect(item).toContainText(
    "Adds screens and panels to the admin, which run with your session",
  );
  await page.getByRole("button", { name: "Approve permissions Reports" }).click();
  await page.getByRole("button", { name: "Activate Reports" }).click();
  await expect(item).toContainText("Active");

  // The link arrives after the first render; the page loads its module through the import map.
  await page.goto("/admin/");
  const links = page.getByRole("list", { name: "Manage" });
  await links.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/\/admin\/plugins\/(@|%40)e2e\/reports\/overview$/);
  await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
  await expect(page.getByText("@e2e/reports en")).toBeVisible();
  // A hook and a dialog with its context: one copy of React, or this breaks.
  await page.getByRole("button", { name: "Counted 0" }).click();
  await expect(page.getByRole("button", { name: "Counted 1" })).toBeVisible();
  await page.getByRole("button", { name: "Details" }).click();
  const dialog = page.getByRole("dialog", { name: "Report details" });
  await expect(dialog).toContainText("Numbers of the site.");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(violations).toEqual([]);

  const spanish = await browser.newContext({ locale: "es-ES", storageState: sessionFile("admin") });
  const es = await spanish.newPage();
  const esViolations = watchPolicy(es);
  await es.goto("/admin/plugins/@e2e/reports/overview");
  await expect(es.getByRole("heading", { name: "Informes", level: 1 })).toBeVisible();
  await expect(
    es.getByRole("list", { name: "Gestión" }).getByRole("link", { name: "Informes" }),
  ).toBeVisible();
  await es.getByRole("button", { name: "Detalles" }).click();
  await expect(es.getByRole("dialog", { name: "Detalles del informe" })).toBeVisible();
  expect(esViolations).toEqual([]);
  await spanish.close();
});

test("admin-ui's patterns (R-3), as a plugin uses them: by keyboard, and the focus back to what opened them", async ({
  page,
}) => {
  const violations = watchPolicy(page);
  await page.goto("/admin/plugins/@e2e/reports/patterns");
  await expect(page.getByRole("heading", { name: "Patterns", level: 1 })).toBeVisible();

  // The table: a named table, its column headings, a numeric column aligned to the end.
  const table = page.getByRole("table", { name: "People" });
  await expect(table.getByRole("columnheader")).toHaveText(["Person", "Role", "Posts", "Actions"]);
  const posts = table.getByRole("cell", { name: "12" });
  expect(await posts.evaluate((cell) => getComputedStyle(cell).textAlign)).toBe("end");
  // A badge is its text, never a color alone.
  await expect(page.getByText("Published", { exact: true })).toBeVisible();

  // The "…" menu: opened from the keyboard, its actions in order, the dangerous one last.
  const actions = page.getByRole("button", { name: "Actions for Alpha" });
  await actions.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Edit", "View", "Delete"]);
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();

  // Edit opens the sheet: the focus goes in, Esc closes it, the focus comes back to "…".
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Edit Alpha" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Name")).toHaveValue("Alpha");
  expect(await sheet.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await sheet.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(actions).toBeFocused();

  // Delete asks first: Cancel has the focus, Esc keeps the row and gives the focus back.
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeFocused();
  await page.keyboard.press("Enter");
  const confirm = page.getByRole("alertdialog", { name: "Delete Alpha?" });
  await expect(confirm).toContainText("This cannot be undone.");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect(table.getByRole("row")).toHaveCount(3);

  // Confirmed: both buttons wait for the action, then the row is gone.
  await actions.click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(table.getByRole("row")).toHaveCount(2);

  // The last row deleted: the empty state, with its action.
  await page.getByRole("button", { name: "Actions for Beta" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No people yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add people" }).click();
  await expect(table.getByRole("row")).toHaveCount(3);

  // axe, in both themes, with the sheet open too.
  for (const scheme of ["light", "dark"] as const) {
    // A fresh page: the buttons' color transitions would be measured halfway.
    await page.emulateMedia({ colorScheme: scheme });
    await page.reload();
    await expect(table).toBeVisible();
    const scan = async (where: string) => {
      const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(
        found
          .filter(({ impact }) => impact === "serious" || impact === "critical")
          .map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`),
        `${where}, ${scheme}`,
      ).toEqual([]);
    };
    await scan("the table");
    await actions.click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(sheet).toBeVisible();
    await scan("the sheet");
    await page.keyboard.press("Escape");
  }
  expect(violations).toEqual([]);
});

test("a page needs its capability: no link, and its address says so", async ({ browser }) => {
  const context = await browser.newContext({ storageState: sessionFile("contributor") });
  const page = await context.newPage();
  await page.goto("/admin/plugins/@e2e/reports/overview");
  await expect(page.getByRole("alert")).toHaveText(
    "This plugin page does not exist, or your account cannot open it.",
  );
  await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0);
  await context.close();
});

test("a plugin's panels: on the dashboard, beside a post and in its settings", async ({ page }) => {
  const violations = watchPolicy(page);
  await page.goto("/admin/");
  await expect(page.getByRole("region", { name: "Reports" })).toContainText("3 reports this week");

  const run = String(Date.now());
  await page.goto("/admin/content/posts/new");
  await expect(page.getByText("posts: not saved yet")).toBeVisible();
  await page.getByLabel(/^Title/).fill(`Panel ${run}`);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/content\/posts\/[0-9a-f-]{36}$/);
  await expect(page.getByText(`posts: panel-${run}`)).toBeVisible();
  // Only the collections it names.
  await page.goto("/admin/content/pages/new");
  await expect(page.getByRole("textbox", { name: /^Title/ })).toBeVisible();
  await expect(page.getByText("pages: not saved yet")).toHaveCount(0);

  await page.goto("/admin/plugins");
  await page.getByRole("button", { name: "Settings Reports" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Reports are sent on Mondays by @e2e/reports",
  );
  expect(violations).toEqual([]);
});

test("a block's own editor, checked like the generated form; a failing one leaves the generated form", async ({
  page,
}) => {
  await page.goto("/admin/content/posts/new");
  const body = page.getByRole("textbox", { name: "Body" });
  await body.click();
  await page.keyboard.type("/metric");
  await expect(page.getByRole("listbox", { name: "Insert a block" })).toBeVisible();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Metric" });
  await expect(dialog).toContainText("Metric editor");
  // What it changes is checked as the generated form checks it, and the editor shows the issues.
  await dialog.getByLabel("Metric name").fill("Visitors");
  await dialog.getByRole("button", { name: "Below zero" }).click();
  await dialog.getByRole("button", { name: "Insert" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: /^value: / })).toBeVisible();
  await dialog.getByRole("button", { name: "Value -5" }).click();
  await expect(dialog.getByRole("button", { name: "Value -4" })).toBeVisible();
  await dialog.getByRole("button", { name: "Below zero" }).click();
  for (let i = 0; i < 6; i += 1) await dialog.getByRole("button", { name: /^Value / }).click();
  await expect(dialog.getByRole("button", { name: "Value 1" })).toBeVisible();
  await dialog.getByRole("button", { name: "Insert" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-block="e2e-reports/metric"]')).toContainText("Visitors");

  // The dialog gives the focus back to the editor: wait for it before typing.
  await expect(body).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("/broken");
  await expect(page.getByRole("listbox", { name: "Insert a block" })).toBeVisible();
  await page.keyboard.press("Enter");
  const broken = page.getByRole("dialog", { name: "Broken metric" });
  await broken.getByLabel("Label").fill("Still editable");
  await broken.getByRole("button", { name: "Insert" }).click();
  await expect(broken).toBeHidden();
  await expect(page.locator('[data-block="e2e-reports/broken"]')).toContainText("Still editable");
});
