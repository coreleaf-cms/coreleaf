import { expect, test } from "@playwright/test";
import { seriousViolations } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN, sessionFile } from "./site.ts";

/**
 * Users (phase 2 task 10): a user created with a generated password, who must
 * change it at the first sign-in; a role change; one's own account protected;
 * a deletion that gives the user's content to another owner; and My account.
 */

test.describe("users", () => {
  test.use({ storageState: sessionFile("admin") });

  test("create, sign in as, change and delete a user", async ({ page, browser }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const run = Date.now().toString(36);
    const email = `dana-${run}@example.com`;

    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
    await expect(page.getByRole("main").getByText("(You)")).toBeVisible();

    // A new author with a generated password, shown once to copy.
    await page.getByRole("button", { name: "New user" }).click();
    const create = page.getByRole("dialog", { name: "New user" });
    await create.getByLabel("Name").fill(`Dana ${run}`);
    await create.getByLabel("Email").fill(email);
    await create.getByLabel("Role").selectOption({ label: "Author" });
    await create.getByRole("button", { name: "Generate" }).click();
    await expect(create.getByRole("button", { name: "Copy" })).toBeVisible();
    await expect(create.getByText("Copy it now: it is not shown again.")).toBeVisible();
    const password = await create.getByLabel("Password").inputValue();
    expect(password).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{20}$/);
    await create.getByRole("button", { name: "Create user" }).click();
    // The new user's panel opens over the list.
    const panel = page.getByRole("dialog", { name: `Dana ${run}` });
    await expect(panel).toBeVisible();

    // The new user must choose their own password, and then writes an entry.
    const dana = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const danaPage = await dana.newPage();
    await danaPage.goto("/admin/sign-in");
    await danaPage.getByLabel("Email").fill(email);
    await danaPage.getByLabel("Password").fill(password);
    await danaPage.getByRole("button", { name: "Sign in" }).click();
    await expect(danaPage).toHaveURL(/\/admin\/change-password$/);
    // Nothing else opens meanwhile.
    await danaPage.goto("/admin/content");
    await expect(danaPage).toHaveURL(/\/admin\/change-password$/);
    const origin = new URL(danaPage.url()).origin;
    const blocked = await danaPage.request.get("/api/collections");
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).error.code).toBe("password_change_required");
    await danaPage.getByLabel("Current password").fill("wrong password");
    await danaPage.getByLabel("New password", { exact: true }).fill("dana's own password");
    await danaPage.getByLabel("Repeat the new password").fill("dana's own password");
    await danaPage.getByRole("button", { name: "Change password" }).click();
    await expect(danaPage.getByText("The current password is not correct")).toBeVisible();
    await danaPage.getByLabel("Current password").fill(password);
    await danaPage.getByLabel("New password", { exact: true }).fill("dana's own password");
    await danaPage.getByLabel("Repeat the new password").fill("dana's own password");
    await danaPage.getByRole("button", { name: "Change password" }).click();
    await expect(danaPage).toHaveURL(/\/admin\/$/);
    const entry = await danaPage.request.post("/api/collections/posts/entries", {
      headers: { origin },
      data: { values: { title: `By Dana ${run}` } },
    });
    expect(entry.status()).toBe(201);
    await dana.close();

    // A new role signs the user out: the form says so before saving.
    await page.reload();
    await panel.getByLabel("Role").selectOption({ label: "Editor" });
    await expect(panel.getByText("Changing the role signs the user out.")).toBeVisible();
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByRole("status")).toHaveText("Saved.");

    // Deleting asks where the content goes and the email typed.
    await panel.getByRole("button", { name: "Delete user" }).click();
    const remove = page.getByRole("dialog", { name: `Delete Dana ${run}?` });
    await expect(remove).toContainText(`Dana ${run} owns 1 entry and 0 media files.`);
    const confirm = remove.getByRole("button", { name: "Delete user" });
    await remove.getByLabel(`Type ${email} to confirm`).fill(email);
    await expect(confirm).toBeDisabled();
    // Contributors cannot own content: they are not offered.
    await expect(remove.getByRole("option", { name: /Carla/ })).toHaveCount(0);
    await remove
      .getByLabel("Give the content to")
      .selectOption({ label: `Admin (${ADMIN.email}) · Administrator` });
    await confirm.click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await expect(page.getByRole("link", { name: `Dana ${run}` })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a member is created and filtered by role (members.spec.ts signs one in)", async ({
    page,
  }) => {
    const run = Date.now().toString(36);
    const email = `mia-${run}@example.com`;
    await page.goto("/admin/users");
    await page.getByRole("button", { name: "New user" }).click();
    const create = page.getByRole("dialog", { name: "New user" });
    await create.getByLabel("Name").fill(`Mia ${run}`);
    await create.getByLabel("Email").fill(email);
    await create.getByLabel("Role").selectOption({ label: "Member" });
    await create.getByRole("button", { name: "Generate" }).click();
    await create.getByRole("button", { name: "Create user" }).click();
    await expect(page.getByRole("dialog", { name: `Mia ${run}` })).toBeVisible();
    await page.goto("/admin/users");
    await page.getByLabel("Role", { exact: true }).selectOption({ label: "Member" });
    await expect(page.getByRole("link", { name: `Mia ${run}` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Admin", exact: true })).toHaveCount(0);
  });

  test("one's own account cannot be deleted nor lose the admin role", async ({ page }) => {
    await page.goto("/admin/users?role=admin");
    await page.getByRole("main").getByRole("link", { name: "Admin", exact: true }).click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByText("This is your account")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Delete user" })).toHaveCount(0);
    await expect(panel.getByText("You cannot remove your own administrator role.")).toBeVisible();
    await panel.getByLabel("Role").selectOption({ label: "Editor" });
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByText("You cannot remove your own admin role")).toBeVisible();
  });

  test("the list's columns, and a user's panel over it: back closes it, focus returns, unsaved changes ask first", async ({
    page,
  }) => {
    await page.goto("/admin/users?role=admin");
    const table = page.getByRole("table", { name: "Users" });
    for (const column of ["User", "Role", "Status", "Last sign-in"]) {
      await expect(table.getByRole("columnheader", { name: column })).toBeVisible();
    }
    const row = table.getByRole("row").filter({ hasText: ADMIN.email });
    await expect(row.getByText("Administrator")).toBeVisible();
    await expect(row.getByText("Active")).toBeVisible();
    // The admin signed in to make this session: never "Never".
    await expect(row.getByRole("cell").nth(3)).not.toHaveText("Never");

    // From the row's "…" menu, by keyboard.
    const actions = row.getByRole("button", { name: /^Actions for/ });
    await actions.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("heading", { name: "Account info" })).toBeVisible();
    await expect(panel.getByText("Last sign-in")).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/users\/[^/?]+\?role=admin$/);
    // The browser's back closes it, and the focus is back on the row.
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/users\?role=admin$/);
    await expect(actions).toBeFocused();

    // Unsaved changes: Esc asks first; keeping them leaves the panel open.
    await row.getByRole("link", { name: "Admin", exact: true }).click();
    await panel.getByLabel("Name").fill("Someone else");
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "Discard your changes?" });
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "Cancel" }).click();
    await expect(panel.getByLabel("Name")).toHaveValue("Someone else");
    // The browser's back asks too; discarding closes it.
    await page.goBack();
    await discard.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/users\?role=admin$/);
    await expect(row.getByRole("link", { name: "Admin", exact: true })).toBeFocused();

    // Accessible in both themes, the list and the panel, and within the CSP.
    const violations = await watchPolicy(page);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/admin/users?role=admin");
      await expect(table).toBeVisible();
      expect(await seriousViolations(page), `the list, ${scheme}`).toEqual([]);
      await row.getByRole("link", { name: "Admin", exact: true }).click();
      await expect(panel.getByRole("heading", { name: "Account info" })).toBeVisible();
      expect(await seriousViolations(page), `the panel, ${scheme}`).toEqual([]);
    }
    expect(await violations()).toEqual([]);

    // An id that does not exist: the list, with a notice.
    await page.goto("/admin/users/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b");
    await expect(page.getByRole("alert")).toHaveText("That user does not exist, or was deleted.");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Users" })).toBeVisible();
  });

  test("my account: the name, from the account menu", async ({ page }) => {
    await page.goto("/admin/");
    await page.getByRole("button", { name: /^Account of/ }).click();
    await page.getByRole("menuitem", { name: "My account" }).click();
    await expect(page.getByRole("heading", { name: "My account", level: 1 })).toBeVisible();
    await expect(page.getByText(ADMIN.email)).toBeVisible();
    const name = page.getByLabel("Name", { exact: true });
    const before = await name.inputValue();
    await name.fill("Admin Renamed");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("status")).toHaveText("Name saved.");
    await expect(
      page.getByRole("button", { name: /^Account of Admin Renamed Administrator$/ }),
    ).toBeVisible();
    await name.fill(before);
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(
      page.getByRole("button", { name: new RegExp(`^Account of ${before} Administrator$`) }),
    ).toBeVisible();
  });
});

test.describe("users in a Spanish browser", () => {
  test.use({ locale: "es-ES", storageState: sessionFile("admin") });

  test("shows the list and the panel in Spanish", async ({ page }) => {
    await page.goto("/admin/users?role=admin");
    const table = page.getByRole("table", { name: "Usuarios" });
    for (const column of ["Usuario", "Rol", "Estado", "Último acceso"]) {
      await expect(table.getByRole("columnheader", { name: column })).toBeVisible();
    }
    await table
      .getByRole("button", { name: /^Acciones de/ })
      .first()
      .click();
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await expect(
      page.getByRole("dialog").getByRole("heading", { name: "Datos de la cuenta" }),
    ).toBeVisible();
  });
});
