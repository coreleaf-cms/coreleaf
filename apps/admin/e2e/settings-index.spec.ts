// Settings' index (the admin's redesign, R-6): groups of rows, each opening
// its page; Appearance and Plugins are left to the sidebar, and every section
// keeps its old address.
import { expect, test } from "@playwright/test";
import { seriousViolations } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { sessionFile } from "./site.ts";

test.describe("Settings' index", () => {
  test.use({ storageState: sessionFile("admin") });

  test("groups each section's row, and opens it", async ({ page }) => {
    const violations = await watchPolicy(page);
    await page.goto("/admin/settings");
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    const main = page.getByRole("main");
    for (const group of ["Site", "System"]) {
      await expect(main.getByRole("heading", { name: group, level: 2 })).toBeVisible();
    }
    // The sidebar leads to these: the index does not repeat them.
    for (const group of ["Appearance", "Plugins"]) {
      await expect(main.getByRole("heading", { name: group, level: 2 })).toHaveCount(0);
    }
    await expect(main.getByRole("link", { name: /^Tokens/ })).toHaveCount(0);
    await expect(main.getByRole("link", { name: /^Forms/ })).toHaveCount(0);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.reload();
      await expect(main.getByRole("heading", { name: "Site", level: 2 })).toBeVisible();
      expect(await seriousViolations(page), `the index, ${scheme}`).toEqual([]);
    }

    // A section: Settings › Reading, its description, and back by the breadcrumb.
    await main.getByRole("link", { name: /^Reading/ }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/reading$/);
    await expect(page.getByRole("heading", { name: "Reading", level: 1 })).toBeVisible();
    await expect(main.getByText("What the home page shows")).toBeVisible();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.reload();
      await expect(page.getByRole("heading", { name: "Reading", level: 1 })).toBeVisible();
      expect(await seriousViolations(page), `a section, ${scheme}`).toEqual([]);
    }
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Settings" })
      .click();
    await expect(page).toHaveURL(/\/admin\/settings$/);

    // A plugin's settings still open from an address, as SEO's row does; closed, the address forgets them.
    await page.goto("/admin/plugins?settings=%40coreleaf%2Fplugin-forms");
    const dialog = page.getByRole("dialog", { name: "Settings of Forms" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/admin\/plugins$/);

    // The old addresses still open their section.
    await page.goto("/admin/settings/system");
    await expect(page.getByRole("heading", { name: "System", level: 1 })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test.describe("in a Spanish browser", () => {
    test.use({ locale: "es-ES" });

    test("shows the index in Spanish", async ({ page }) => {
      await page.goto("/admin/settings");
      await expect(page.getByRole("heading", { name: "Ajustes", level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Sitio", level: 2 })).toBeVisible();
      await page.getByRole("link", { name: /^General/ }).click();
      await expect(
        page
          .getByRole("navigation", { name: "Ruta de navegación" })
          .getByRole("link", { name: "Ajustes" }),
      ).toBeVisible();
    });
  });

  test("opens Email, which says how to set a mail server when the site has none (ADR 0059)", async ({
    page,
  }) => {
    const violations = await watchPolicy(page);
    await page.goto("/admin/settings");
    const main = page.getByRole("main");
    await main.getByRole("link", { name: /^Email/ }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/email$/);
    await expect(page.getByRole("heading", { name: "Email", level: 1 })).toBeVisible();
    await expect(main.getByText(/Your site has no mail server/)).toBeVisible();
    await expect(main.getByText(/transport: "smtp"/)).toBeVisible();
    await expect(main.getByText(/Waiting to be sent: 0/)).toBeVisible();
    // No server: nothing to test.
    await expect(main.getByRole("button", { name: "Send a test email" })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    expect(await violations()).toEqual([]);
  });
});

test.describe("without the settings", () => {
  test.use({ storageState: sessionFile("contributor") });

  test("a contributor is sent to the dashboard", async ({ page }) => {
    await page.goto("/admin/settings");
    await expect(page).toHaveURL(/\/admin\/$/);
  });
});
