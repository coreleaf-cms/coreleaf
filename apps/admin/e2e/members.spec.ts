import { expect, test } from "@playwright/test";
import { MEMBER } from "./site.ts";

/**
 * A member (ADR 0009) on the base theme's site, whose sign-in limit is its
 * own: signed in once, told in English and in Spanish that the admin is not
 * for them, never a raw 403, and able to sign out.
 */
test("a member signs in and is told the admin is not for them, in English and Spanish", async ({
  browser,
}) => {
  const en = await browser.newContext({ locale: "en-US" });
  const page = await en.newPage();
  await page.goto("/admin/sign-in");
  await page.getByLabel("Email").fill(MEMBER.email);
  await page.getByLabel("Password").fill(MEMBER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/no-access$/);
  await expect(
    page.getByRole("heading", { name: "Your account has no access to the admin" }),
  ).toBeVisible();
  // Nothing else opens; the API answers 403, as to any user without the capability.
  await page.goto("/admin/content");
  await expect(page).toHaveURL(/\/admin\/no-access$/);
  expect((await page.request.get("/api/authors")).status()).toBe(403);
  const session = await en.storageState();
  await en.close();

  // The same session in Spanish: one sign-in only.
  const es = await browser.newContext({ locale: "es-ES", storageState: session });
  const spanish = await es.newPage();
  await spanish.goto("/admin/");
  await expect(spanish).toHaveURL(/\/admin\/no-access$/);
  await expect(
    spanish.getByRole("heading", { name: "Tu cuenta no tiene acceso al panel" }),
  ).toBeVisible();
  await spanish.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(spanish).toHaveURL(/\/admin\/sign-in/);
  await es.close();
});
