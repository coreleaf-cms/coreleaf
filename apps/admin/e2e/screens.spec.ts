// Screenshots of the admin's main screens, in English and Spanish, light and
// dark (the redesign's R-0, R-1 and R-7): references to compare by eye, not a
// test that must stay equal. R-0's, before the redesign, are light only, in
// `<folder>/<language>`; from R-1 on, in `<folder>/<theme>/<language>`. Run
// only on request:
//
//   CMS_E2E_SCREENS=<folder> pnpm exec playwright test --project screens
//
// Each screen waits for its heading, so a screenshot is never of a spinner.
import { expect, test } from "@playwright/test";
import { SCREENS } from "./screen-list.ts";
import { sessionFile } from "./site.ts";

const folder = process.env["CMS_E2E_SCREENS"] ?? "";

for (const [language, scheme] of [
  ["en", "light"],
  ["es", "light"],
  ["en", "dark"],
  ["es", "dark"],
] as const) {
  test.describe(`the admin's screens in ${language}, ${scheme}`, () => {
    test.use({
      locale: language === "en" ? "en-US" : "es-ES",
      colorScheme: scheme,
      viewport: { width: 1440, height: 900 },
      storageState: sessionFile("admin"),
    });

    for (const screen of SCREENS) {
      test(screen.name, async ({ page }) => {
        await page.goto(screen.path);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.screenshot({
          path: `${folder}/${scheme}/${language}/${screen.name}.jpg`,
          type: "jpeg",
          quality: 80,
          fullPage: true,
        });
      });
    }

    test.describe("signed out", () => {
      test.use({ storageState: { cookies: [], origins: [] } });

      test("sign-in", async ({ page }) => {
        await page.goto("/admin/sign-in");
        await expect(
          page.getByRole("button", { name: language === "en" ? "Sign in" : "Iniciar sesión" }),
        ).toBeVisible();
        await page.screenshot({
          path: `${folder}/${scheme}/${language}/sign-in.jpg`,
          type: "jpeg",
          quality: 80,
        });
      });
    });
  });
}
