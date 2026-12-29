import { expect, test as setup } from "@playwright/test";
import { ADMIN, CONTRIBUTOR, sessionFile } from "./site.ts";

// Signs in once as the admin and once as a contributor, and saves both sessions.
// The admin creates the contributor with a temporary password, which the
// contributor must replace at the first sign-in (D5 of phase 2 task 10).

const TEMPORARY = "chosen by the admin";

setup("sign in as the admin and as a contributor", async ({ browser }) => {
  const admin = await browser.newPage();
  await admin.goto("/admin/sign-in");
  await admin.getByLabel("Email").fill(ADMIN.email);
  await admin.getByLabel("Password").fill(ADMIN.password);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await expect(admin).toHaveURL(/\/admin\/$/);
  await admin.context().storageState({ path: sessionFile("admin") });

  const created = await admin.request.post("/api/users", {
    headers: { origin: new URL(admin.url()).origin },
    data: { ...CONTRIBUTOR, password: TEMPORARY, role: "contributor" },
  });
  expect(created.status()).toBe(201);
  await admin.close();

  const contributor = await browser.newPage();
  await contributor.goto("/admin/sign-in");
  await contributor.getByLabel("Email").fill(CONTRIBUTOR.email);
  await contributor.getByLabel("Password").fill(TEMPORARY);
  await contributor.getByRole("button", { name: "Sign in" }).click();
  await expect(contributor).toHaveURL(/\/admin\/change-password$/);
  await expect(contributor.getByText("An administrator set your password.")).toBeVisible();
  await contributor.getByLabel("Current password").fill(TEMPORARY);
  await contributor.getByLabel("New password", { exact: true }).fill(CONTRIBUTOR.password);
  await contributor.getByLabel("Repeat the new password").fill(CONTRIBUTOR.password);
  await contributor.getByRole("button", { name: "Change password" }).click();
  await expect(contributor).toHaveURL(/\/admin\/$/);
  await contributor.context().storageState({ path: sessionFile("contributor") });
  await contributor.close();
});
