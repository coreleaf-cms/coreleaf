// The admin's shell (the redesign's R-2): every screen opens from the sidebar,
// for the admin and a contributor (the editor's, in menus.spec.ts); the sidebar collapses to a rail that survives a reload; below
// 1024 px it is a drawer that traps the focus and closes with Esc; the theme's
// choice holds.
import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

const nav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });

/** Follows each link of the sidebar: its screen shows a heading, and the link is the current one. */
async function openEverySidebarLink(page: Page) {
  await page.goto("/admin/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // The plugins' pages arrive after the first render.
  await page.waitForLoadState("networkidle");
  const names = await nav(page).getByRole("link").allTextContents();
  expect(names.length).toBeGreaterThan(1);
  // By address: other specs give several collections the same name on this site,
  // and add links while this one runs, so neither names nor positions are stable.
  const hrefs = await nav(page)
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  for (const href of hrefs) {
    const link = nav(page).locator(`a[href="${href}"]`).first();
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  return names;
}

test.describe("as the admin", () => {
  test.use({ storageState: sessionFile("admin") });

  test("every screen opens from the sidebar", async ({ page }) => {
    const names = await openEverySidebarLink(page);
    for (const name of ["Dashboard", "Pages", "Posts", "Media", "Menus", "Settings", "Forms"]) {
      expect(names).toContain(name);
    }
  });

  test("the sidebar collapses to a rail of icons, which survives a reload", async ({ page }) => {
    await page.goto("/admin/");
    const collapse = page.getByRole("button", { name: "Collapse the sidebar" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();
    const expand = page.getByRole("button", { name: "Expand the sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    // The labels stay the links' names; a tooltip shows them on hover and on the keyboard's focus.
    const posts = nav(page).getByRole("link", { name: "Posts" });
    const tip = posts.locator("[aria-hidden]").filter({ hasText: "Posts" });
    await expect(tip).toBeHidden();
    await posts.hover();
    await expect(tip).toBeVisible();
    await page.mouse.move(800, 600);
    await expect(tip).toBeHidden();
    await nav(page).getByRole("link", { name: "Pages" }).focus();
    await page.keyboard.press("Tab");
    await expect(posts).toBeFocused();
    await expect(tip).toBeVisible();

    await page.reload();
    await expect(page.getByRole("button", { name: "Expand the sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand the sidebar" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Collapse the sidebar" })).toBeVisible();
  });

  test("below 1024 px the sidebar is a drawer: it traps the focus and closes with Esc", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 800 });
    await page.goto("/admin/");
    await expect(nav(page)).toHaveCount(0);
    const open = page.getByRole("button", { name: "Open the navigation" });
    await open.click();
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    await expect(drawer).toBeVisible();
    // The focus stays inside while tabbing.
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      expect(await drawer.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(open).toBeFocused();

    // A link followed closes it.
    await open.click();
    await drawer.getByRole("link", { name: "Posts" }).click();
    await expect(page.getByRole("heading", { name: "Posts", level: 1 })).toBeVisible();
    await expect(drawer).toHaveCount(0);
  });

  test("the theme's choice is applied at once and kept", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/admin/");
    const theme = page.getByRole("group", { name: "Theme" });
    await expect(theme.getByRole("button", { name: "System" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The logo of the theme shown, named once: the other file is not displayed.
    const logo = page.getByRole("complementary").getByRole("img", { name: "CoreLeaf" });
    await expect(logo).toHaveAttribute("src", /logo-light/);
    await theme.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(logo).toHaveAttribute("src", /logo-dark/);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(theme.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await theme.getByRole("button", { name: "System" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
  });
});

test.describe("as a contributor", () => {
  test.use({ storageState: sessionFile("contributor") });

  test("every screen opens from the sidebar, and only those of the role", async ({ page }) => {
    const names = await openEverySidebarLink(page);
    for (const name of ["Structure", "Users", "Plugins", "Appearance", "Settings", "Menus"]) {
      expect(names).not.toContain(name);
    }
  });
});
