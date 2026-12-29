import { expect, test } from "@playwright/test";
import { ADMIN } from "./site.ts";

// The menus' site turns uploads off in its cms.config.ts (ADR 0044).
test.use({ storageState: { cookies: [], origins: [] } });

test("with uploads turned off, Plugins and Appearance offer none, and the API refuses one", async ({
  page,
}) => {
  await page.goto("/admin/sign-in");
  await page.getByLabel("Email").fill(ADMIN.email);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);

  await page.goto("/admin/plugins");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByLabel("Upload a plugin")).toHaveCount(0);
  await page.goto("/admin/appearance/theme");
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Upload a theme")).toHaveCount(0);

  const origin = new URL(page.url()).origin;
  const refused = await page.request.fetch("/api/plugins/upload", {
    method: "POST",
    headers: { origin, "content-type": "application/zip" },
    data: Buffer.from("PK"),
  });
  expect(refused.status()).toBe(403);
});
