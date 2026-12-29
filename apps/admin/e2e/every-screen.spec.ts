// The redesign's quality pass (R-7): every main screen, in both themes, has no
// serious or critical WCAG 2.2 AA violation, breaks no rule of the CSP, and
// marks one sidebar item at most as the current one.
import { expect, test } from "@playwright/test";
import { seriousViolations } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { SCREENS } from "./screen-list.ts";
import { sessionFile } from "./site.ts";

for (const scheme of ["light", "dark"] as const) {
  test.describe(`every screen, ${scheme}`, () => {
    test.use({ colorScheme: scheme, storageState: sessionFile("admin") });

    test("passes axe and the CSP", async ({ page }) => {
      test.slow();
      const violations = await watchPolicy(page);
      const found: Record<string, string[]> = {};
      for (const screen of SCREENS) {
        await page.goto(screen.path);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        const serious = await seriousViolations(page);
        // The sidebar marks one screen at most as the current one.
        const current = await page
          .getByRole("navigation", { name: "Main navigation" })
          .locator('[aria-current="page"]')
          .count();
        if (current > 1) serious.push(`${current} sidebar items are current`);
        if (serious.length > 0) found[screen.name] = serious;
      }
      expect(found).toEqual({});
      expect(await violations()).toEqual([]);
    });

    test.describe("signed out", () => {
      test.use({ storageState: { cookies: [], origins: [] } });

      test("the sign-in passes axe", async ({ page }) => {
        await page.goto("/admin/sign-in");
        await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);
      });
    });
  });
}
