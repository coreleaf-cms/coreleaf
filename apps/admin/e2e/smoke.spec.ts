import { expect, type Page, test } from "@playwright/test";
import { ADMIN } from "./site.ts";

/** Collects what the admin's Content-Security-Policy blocks (ADR 0018). */
function watchPolicy(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  page.on("pageerror", (error) => violations.push(`page error: ${error.message}`));
  return violations;
}

test("signs in, sees the dashboard and the navigation, and signs out", async ({ page }) => {
  const violations = watchPolicy(page);

  await page.goto("/admin/");
  await expect(page).toHaveURL(/\/admin\/sign-in\?redirect=/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill("a wrong password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("The email or the password is not correct.");

  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/$/);

  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Its three groups (the redesign's R-2): Content opens with Pages and Posts and
  // closes with Media; Manage has the taxonomies and Menus; Admin, the rest.
  const contentLinks = nav.getByRole("list", { name: "Content" }).getByRole("link");
  await expect(contentLinks.first()).toHaveText("Pages");
  await expect(contentLinks.nth(1)).toHaveText("Posts");
  await expect(contentLinks.last()).toHaveText("Media");
  const manage = nav.getByRole("list", { name: "Manage" });
  await expect(manage.getByRole("link", { name: "Categories" })).toBeVisible();
  await expect(manage.getByRole("link", { name: "Menus" })).toBeVisible();
  await expect(nav.getByRole("list", { name: "Admin" }).getByRole("link")).toHaveText([
    "Structure",
    "Users",
    "Plugins",
    "Appearance",
    "Settings",
  ]);
  // The CMS's version at the bottom, from /api/me.
  await expect(page.getByText(/^CoreLeaf v\d+\.\d+\.\d+/)).toBeVisible();
  // The site's name and a link to it.
  const site = await page.evaluate(async () => {
    const response = await fetch("/api/site");
    return (await response.json()) as { name: string | null; url: string };
  });
  await expect(page.getByText(site.name ?? new URL(site.url).host, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "View site" })).toHaveAttribute("href", site.url);
  const posts = nav.getByRole("link", { name: "Posts" });
  await posts.click();
  await expect(page.getByRole("heading", { name: "Posts" })).toBeVisible();
  await expect(posts).toHaveAttribute("aria-current", "page");
  // A first-level screen has no breadcrumbs.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);

  // `/content` goes to the first collection the user can edit.
  await page.goto("/admin/content");
  await expect(page).toHaveURL(/\/admin\/content\/pages$/);

  await nav.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  // Settings' index is a first-level screen; a section's page is under it (R-6).
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
  await page
    .getByRole("main")
    .getByRole("link", { name: /^General/ })
    .click();
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("listitem"),
  ).toHaveText(["Settings", "General"]);

  // A client route loads from the server too, after a reload.
  await page.reload();
  await expect(page.getByRole("heading", { name: "General", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: /^Account of/ }).click();
  await expect(page.getByRole("menu")).toContainText("Administrator");
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goto("/admin/settings");
  await expect(page).toHaveURL(/\/admin\/sign-in/);

  expect(violations).toEqual([]);
});

test.describe("in a Spanish browser", () => {
  test.use({ locale: "es-ES" });

  test("shows the admin in Spanish", async ({ page }) => {
    await page.goto("/admin/sign-in");
    await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
  });
});
