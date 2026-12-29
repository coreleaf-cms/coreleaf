// The admin's theme (the redesign's R-1, ADR 0019): the chosen one is the first
// paint's, the system's is the default, and both themes pass axe, on the admin
// and on a bundled plugin's built page, which follows them through the tokens.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { sessionFile } from "./site.ts";

test.use({ storageState: sessionFile("admin") });

/** The background token of each theme, as the browser computes it. */
const BACKGROUND = { light: "rgb(247, 248, 250)", dark: "rgb(15, 20, 26)" };

const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

async function axe(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const serious = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  expect(
    serious.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`),
    where,
  ).toEqual([]);
}

test("the chosen theme is the first paint's: it is set before the admin's script runs", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("cms-admin-theme", "dark"));
  // The admin's script is held: what the browser paints meanwhile has no React in it.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/admin\/assets\/index-[\w-]+\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/admin/", { waitUntil: "commit" });

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => background(page)).toBe(BACKGROUND.dark);
  expect(await page.locator("#root").evaluate((root) => root.childElementCount)).toBe(0);

  release();
  await expect(page.locator("#root > *").first()).toBeAttached();
  expect(await background(page)).toBe(BACKGROUND.dark);
});

test("without a choice the admin follows the system's theme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/admin/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  expect(await background(page)).toBe(BACKGROUND.dark);

  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => background(page)).toBe(BACKGROUND.light);
});

/** The dashboard, and a bundled plugin's page built before the new tokens and not rebuilt. */
const PAGES = [
  { name: "the dashboard", path: "/admin/" },
  { name: "the forms plugin's built page", path: "/admin/plugins/@coreleaf/plugin-forms/forms" },
];

for (const scheme of ["light", "dark"] as const) {
  for (const { name, path } of PAGES) {
    test(`the ${scheme} theme passes axe on ${name}`, async ({ page }) => {
      const violations = await watchPolicy(page);
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      expect(await background(page)).toBe(BACKGROUND[scheme]);
      // Before axe, whose injection the admin's policy reports.
      expect(await violations()).toEqual([]);
      await axe(page, `${name}, ${scheme}`);
    });
  }
}
