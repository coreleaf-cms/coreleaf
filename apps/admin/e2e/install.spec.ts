import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { FRESH_SITE, FRESH_OWNER as owner } from "./site.ts";

/** The last link to the installer the site printed in its log. */
function installLink(): string {
  const dir = process.env[FRESH_SITE.dirVariable];
  if (dir === undefined) throw new Error(`${FRESH_SITE.dirVariable} is not set`);
  const link = readFileSync(join(dir, "install-link.txt"), "utf8").trim().split("\n").at(-1);
  if (link === undefined) throw new Error("The site printed no installer link");
  return link;
}

test("installs a new site, then changes its settings", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const site = `http://localhost:${FRESH_SITE.port}`;

  await test.step("a site without users opens the installer", async () => {
    await page.goto(`${site}/admin/`);
    await expect(page).toHaveURL(/\/admin\/install/);
    // Without the link's token, the installer asks for it.
    await expect(page.getByLabel("Setup token")).toBeVisible();
  });

  await test.step("the link installs the site and signs the admin in", async () => {
    await page.goto(installLink());
    await expect(page.getByRole("heading", { name: "Install your site" })).toBeVisible();
    // The token is taken from the link, and out of the address bar.
    await expect(page.getByLabel("Setup token")).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe("");

    await page.getByLabel("Site name").fill("Panadería Ana");
    await page.getByLabel("Site language").selectOption("es");
    await page.getByLabel("Your name").fill(owner.name);
    await page.getByLabel("Email").fill(owner.email);
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: "Install" }).click();
    await expect(page.getByText("Use at least 8 characters")).toBeVisible();

    // The site has a starter's sample content: offered, unchecked outside cms dev.
    const sample = page.getByLabel("Add sample content");
    await expect(sample).not.toBeChecked();
    await sample.check();
    await page.getByLabel("Password").fill(owner.password);
    await page.getByRole("button", { name: "Install" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await expect(page.getByText("Your site is ready. Welcome!")).toBeVisible();
    await expect(page.getByText("Welcome, Ana.")).toBeVisible();
    // Loaded after the installer answered, in the site's language.
    await expect(page.getByText("The sample content is ready")).toBeVisible();
  });

  await test.step("the sample content is there, in Spanish", async () => {
    await page.goto(`${site}/admin/content/pages`);
    await expect(page.getByRole("link", { name: "Bienvenida" })).toBeVisible();
  });

  await test.step("the installer is gone", async () => {
    await page.goto(`${site}/admin/install`);
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });

  await test.step("the settings show the answers, a locked setting and an unreadable secret", async () => {
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Settings" })
      .click();
    // Settings' index: each row opens its section's page (the redesign's R-6).
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/settings$/);
    await page
      .getByRole("main")
      .getByRole("link", { name: /^General/ })
      .click();
    await expect(page).toHaveURL(/\/admin\/settings\/general$/);
    await expect(page.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Site name")).toHaveValue("Panadería Ana");
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await crumbs.getByRole("link", { name: "Settings" }).click();
    await page
      .getByRole("main")
      .getByRole("link", { name: /^Language/ })
      .click();
    await expect(page.getByRole("combobox", { name: "Site language" })).toHaveValue("Español");

    await crumbs.getByRole("link", { name: "Settings" }).click();
    await page
      .getByRole("main")
      .getByRole("link", { name: /^Media/ })
      .click();
    const pdfs = page.getByLabel("PDFs");
    await expect(pdfs).toBeDisabled();
    await expect(pdfs).toHaveValue("inline");
    await expect(pdfs).toHaveAccessibleDescription("Defined in cms.config.ts");

    const unreadable = page
      .getByRole("alert")
      .filter({ hasText: "Secrets that can no longer be read" });
    await expect(unreadable).toContainText("smtp.password");
  });

  await test.step("a change waits in the bar until it is saved; leaving asks first", async () => {
    await page.goto(`${site}/admin/settings/general`);
    const bar = page.getByRole("region", { name: "Unsaved changes" });
    await expect(bar).toHaveCount(0);
    await page.getByLabel("Site name").fill("Panadería de Ana");
    await expect(bar).toBeVisible();
    // A section is a page of its own: leaving it with changes asks, and staying keeps them.
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Settings" })
      .click();
    const leave = page.getByRole("dialog", { name: "Leave without saving?" });
    await leave.getByRole("button", { name: "Stay" }).click();
    await expect(page).toHaveURL(/\/admin\/settings\/general$/);
    await expect(page.getByLabel("Site name")).toHaveValue("Panadería de Ana");
    await bar.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByLabel("Site name")).toHaveValue("Panadería Ana");
    await expect(bar).toHaveCount(0);

    await page.getByLabel("Site name").fill("Panadería de Ana");
    await bar.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    await expect(bar).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Site name")).toHaveValue("Panadería de Ana");
  });

  await test.step("the site's time zone: UTC by default, an IANA name saved, anything else refused", async () => {
    const zone = page.getByLabel("Time zone");
    await expect(zone).toHaveValue("UTC");
    const bar = page.getByRole("region", { name: "Unsaved changes" });
    await zone.fill("Mars/Base");
    await bar.getByRole("button", { name: "Save changes" }).click();
    await expect(zone).toHaveAttribute("aria-invalid", "true");
    await zone.fill("America/Caracas");
    await bar.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Time zone")).toHaveValue("America/Caracas");
  });

  await test.step("an unreadable secret is entered again", async () => {
    await page.goto(`${site}/admin/settings`);
    await page
      .getByRole("main")
      .getByRole("link", { name: /^Secrets/ })
      .click();
    await page.getByLabel("smtp.password").fill("a new password");
    // Every secret has its button, named by it for screen readers.
    await page.getByRole("button", { name: /^Save secret\W+smtp\.password$/ }).click();
    await expect(page.getByText("Set", { exact: true })).toBeVisible();
    // The bundled forms plugin's webhook secret was made with the old key too.
    const webhook = "plugin.@coreleaf/plugin-forms.webhookSecret";
    await page.getByLabel(webhook).fill("a new webhook secret");
    await page.getByRole("button", { name: /^Save secret\W+plugin\.@coreleaf/ }).click();
    await expect(page.getByText("Secrets that can no longer be read")).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});
