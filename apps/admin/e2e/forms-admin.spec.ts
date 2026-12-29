import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { sessionFile } from "./site.ts";

/**
 * The bundled forms plugin's admin (phase 4 step 5d-3, ADR 0037): an admin
 * makes a form with its field editor, an editor puts it on a page with the
 * block's editor, and the admin reads, exports and deletes its submissions,
 * in English and in Spanish, with no serious accessibility violation and
 * nothing the admin's Content-Security-Policy blocks.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: sessionFile("admin"), viewport: { width: 1280, height: 800 } });

const SUBMIT = "/api/forms/@coreleaf/plugin-forms/submit";

/** What the admin's CSP blocks, and page errors. */
function watchPolicy(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  page.on("pageerror", (error) => violations.push(`page error: ${error.message}`));
  return violations;
}

async function axe(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const serious = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  expect(
    serious.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`),
    where,
  ).toEqual([]);
}

const LANGUAGES = {
  English: {
    locale: "en-US",
    nav: "Main navigation",
    forms: "Forms",
    submissions: "Submissions",
    newForm: "New form",
    title: "Title",
    label: "Label",
    id: "Name in the data",
    type: "Type",
    choice: "Choice from a list",
    addField: "Add a field",
    field: (n: number) => new RegExp(`^Field ${n}:`),
    value: (n: number) => `Value ${n}`,
    optionLabel: (n: number) => `Label ${n}`,
    addOption: "Add an option",
    consent: "Ask for consent",
    consentText: "Consent text",
    message: "Message once sent",
    save: "Save",
    created: "Form created.",
    saved: "Saved.",
    back: "Back to forms",
    required: "Fill this in.",
    invalid: "Check the marked values.",
    count: "1 submission",
    download: "Download CSV",
    deleteAll: "Delete all",
    deleteAllBody: "1 submission is deleted. It cannot be recovered.",
    deletedAll: "1 submission was deleted.",
    none: "No submissions yet.",
    slash: "/form",
    block: "Form",
    insert: "Insert",
    publish: "Publish",
    blockForm: "Form",
    actionsOf: (title: string) => `Actions for “${title}”`,
    deleteTitle: (title: string) => `Delete ${title}?`,
    deleteConfirm: "Delete",
    deleted: (title: string) => `${title} was deleted.`,
    webhook: "Webhook",
    show: "Show the secret",
    make: "Make a secret",
    editBlock: "Edit Form",
    gone: "The form this block showed no longer exists. Choose another one.",
    cancel: "Cancel",
  },
  Spanish: {
    locale: "es-ES",
    nav: "Navegación principal",
    forms: "Formularios",
    submissions: "Envíos",
    newForm: "Nuevo formulario",
    title: "Título",
    label: "Etiqueta",
    id: "Nombre en los datos",
    type: "Tipo",
    choice: "Elección de una lista",
    addField: "Añadir un campo",
    field: (n: number) => new RegExp(`^Campo ${n}:`),
    value: (n: number) => `Valor ${n}`,
    optionLabel: (n: number) => `Etiqueta ${n}`,
    addOption: "Añadir una opción",
    consent: "Pedir consentimiento",
    consentText: "Texto del consentimiento",
    message: "Mensaje al enviar",
    save: "Guardar",
    created: "Formulario creado.",
    saved: "Guardado.",
    back: "Volver a los formularios",
    required: "Rellena este valor.",
    invalid: "Revisa los valores marcados.",
    count: "1 envío",
    download: "Descargar CSV",
    deleteAll: "Borrar todos",
    deleteAllBody: "Se borra 1 envío. No se puede recuperar.",
    deletedAll: "Se borró 1 envío.",
    none: "Aún no hay envíos.",
    slash: "/formulario",
    block: "Formulario",
    insert: "Insertar",
    publish: "Publicar",
    blockForm: "Formulario",
    actionsOf: (title: string) => `Acciones de «${title}»`,
    deleteTitle: (title: string) => `¿Borrar ${title}?`,
    deleteConfirm: "Borrar",
    deleted: (title: string) => `Se borró ${title}.`,
    webhook: "Webhook",
    show: "Mostrar el secreto",
    make: "Crear un secreto",
    editBlock: "Editar Formulario",
    gone: "El formulario que mostraba este bloque ya no existe. Elige otro.",
    cancel: "Cancelar",
  },
} as const;

for (const [language, words] of Object.entries(LANGUAGES)) {
  test(`an admin makes a form, puts it on a page, and reads, exports and deletes its submissions, in ${language}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      locale: words.locale,
      storageState: sessionFile("admin"),
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const violations = watchPolicy(page);
    const formTitle = `Contact ${language} ${Date.now()}`;

    // The sidebar links the plugin's pages, in its Manage group.
    await page.goto("/admin/");
    await page
      .getByRole("navigation", { name: words.nav })
      .getByRole("link", { name: words.forms, exact: true })
      .click();
    await expect(page.getByRole("heading", { name: words.forms, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: words.webhook })).toBeVisible();
    // Made when the plugin was activated, or now: then the site needs its encryption key.
    const webhook = page.getByRole("region", { name: words.webhook });
    await expect(
      webhook.getByRole("button", { name: new RegExp(`^(${words.show}|${words.make})$`) }),
    ).toBeVisible();
    await axe(page, "the Forms page");

    // A new form: what is missing is said beside its control, before anything is sent.
    await page.getByRole("button", { name: words.newForm }).click();
    await page.getByRole("button", { name: words.save }).click();
    await expect(page.getByRole("alert").filter({ hasText: words.invalid })).toBeVisible();
    const title = page.getByLabel(words.title, { exact: true });
    await expect(title).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(words.required).first()).toBeVisible();

    await title.fill(formTitle);
    const first = page.getByRole("listitem", { name: words.field(1) });
    await first.getByLabel(words.label, { exact: true }).fill("Full name");
    // Its name follows the label.
    await expect(first.getByLabel(words.id)).toHaveValue("full_name");
    await page.getByRole("button", { name: words.addField }).click();
    const second = page.getByRole("listitem", { name: words.field(2) });
    await second.getByLabel(words.type).selectOption({ label: words.choice });
    await second.getByLabel(words.label, { exact: true }).fill("Topic");
    await second.getByLabel(words.value(1)).fill("sales");
    await second.getByLabel(words.optionLabel(1)).fill("Sales");
    await second.getByRole("button", { name: words.addOption }).click();
    await second.getByLabel(words.value(2)).fill("support");
    await second.getByLabel(words.optionLabel(2)).fill("Support");
    await page.getByLabel(words.consent).check();
    await page.getByLabel(words.consentText).fill("I agree to be written back");
    await page.getByLabel(words.message).fill("Thanks!");
    await axe(page, "the form editor");
    await page.getByRole("button", { name: words.save }).click();
    await expect(page.getByRole("status").filter({ hasText: words.created })).toBeVisible();
    await page.getByLabel(words.message).fill("Thanks, we write back soon.");
    await page.getByRole("button", { name: words.save }).click();
    await expect(page.getByRole("status").filter({ hasText: words.saved })).toBeVisible();
    await page.getByRole("button", { name: words.back }).click();
    const row = page.getByRole("row", { name: new RegExp(formTitle) });
    await expect(row).toBeVisible();

    // The block's editor chooses it; the site shows it.
    const forms = (await (
      await page.request.get("/api/plugins/@coreleaf/plugin-forms/form-choices")
    ).json()) as { items: { id: string; title: string }[] };
    const form = forms.items.find((item) => item.title === formTitle);
    if (form === undefined) throw new Error("The form was not saved");
    await page.goto("/admin/content/pages/new");
    await page
      .getByLabel(/^(Title|Título)/)
      .first()
      .fill(`Write to us ${language}`);
    await page.getByRole("textbox", { name: /^(Body|Cuerpo|Contenido)$/ }).click();
    await page.keyboard.type(words.slash);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: words.block });
    await dialog.getByLabel(words.blockForm, { exact: true }).selectOption({ label: formTitle });
    await axe(page, "the block's editor");
    await dialog.getByRole("button", { name: words.insert }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: words.publish }).first().click();
    await expect(page).toHaveURL(/\/admin\/content\/pages\/[0-9a-f-]{36}$/);
    const id = page.url().split("/").at(-1);
    const entry = (await (
      await page.request.get(`/api/collections/pages/entries/${id}`)
    ).json()) as { slug: string };
    const site = await context.newPage();
    await site.goto(`/${entry.slug}`);
    await expect(site.locator("form.cms-form")).toBeVisible();
    await expect(site.getByLabel("Topic")).toBeVisible();

    // A submission, sent as a plain form from the site.
    const sent = await page.request.post(SUBMIT, {
      headers: { origin: new URL(page.url()).origin },
      form: {
        form: form.id,
        full_name: "Ana",
        topic: "support",
        consent: "on",
        cms_website: "",
      },
      maxRedirects: 0,
    });
    expect(sent.status()).toBe(303);

    // Read, exported, deleted after the server's count.
    await page.goto("/admin/plugins/@coreleaf/plugin-forms/forms");
    await page
      .getByRole("row", { name: new RegExp(formTitle) })
      .getByRole("link", { name: words.count })
      .click();
    await expect(page.getByRole("heading", { name: words.submissions, level: 1 })).toBeVisible();
    const table = page.getByRole("table", { name: formTitle });
    await expect(table.getByRole("columnheader", { name: "Full name" })).toBeVisible();
    await expect(table.getByRole("cell", { name: "Ana" })).toBeVisible();
    await expect(table.getByRole("cell", { name: "support" })).toBeVisible();
    await axe(page, "the Submissions page");
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: words.download }).click();
    const csv = await download;
    expect(csv.suggestedFilename()).toMatch(/^contact-[a-z]+-\d+-\d{4}-\d{2}-\d{2}\.csv$/);
    await page.getByRole("button", { name: words.deleteAll }).click();
    const confirm = page.getByRole("alertdialog", { name: new RegExp(formTitle) });
    await expect(confirm).toContainText(words.deleteAllBody);
    await confirm.getByRole("button", { name: words.deleteAll }).click();
    await expect(page.getByRole("status").filter({ hasText: words.deletedAll })).toBeVisible();
    await expect(page.getByText(words.none)).toBeVisible();

    // Deleted: an empty form goes after its confirmation.
    await page.goto("/admin/plugins/@coreleaf/plugin-forms/forms");
    await page.getByRole("button", { name: words.actionsOf(formTitle) }).click();
    await page.getByRole("menuitem", { name: words.deleteConfirm }).click();
    const deleting = page.getByRole("alertdialog", { name: words.deleteTitle(formTitle) });
    await deleting.getByRole("button", { name: words.deleteConfirm }).click();
    await expect(
      page.getByRole("status").filter({ hasText: words.deleted(formTitle) }),
    ).toBeVisible();

    // A block whose form is gone says so in the editor, and the site shows nothing.
    await page.goto(`/admin/content/pages/${id}`);
    await page.locator('[data-block="forms/form"]').click();
    await page.getByRole("button", { name: words.editBlock }).click();
    await expect(page.getByRole("dialog", { name: words.block })).toContainText(words.gone);
    await page.getByRole("button", { name: words.cancel }).click();
    await site.goto(`/${entry.slug}`);
    await expect(site.locator("form.cms-form")).toHaveCount(0);

    expect(violations).toEqual([]);
    await context.close();
  });
}
