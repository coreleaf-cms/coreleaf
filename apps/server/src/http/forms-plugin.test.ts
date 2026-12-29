import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { MailEnvelope, MailTransport } from "@coreleaf/core";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import type { EntryResponse, SystemStatusResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import {
  bootTestServer,
  type Client,
  SITE,
  signInAdmin,
  signInAs,
  testFolder,
} from "../test-helpers.ts";

/** The bundled `forms` plugin (phase 4 step 5d): on by default, its forms are data. */

const BASE = "/api/plugins/@coreleaf/plugin-forms";
const SUBMIT = "/api/forms/@coreleaf/plugin-forms/submit";
const PAGES = "/api/collections/pages/entries";

interface Form {
  id: string;
  version: number;
  submissions: number;
}

const contact = (overrides: Record<string, unknown> = {}) => ({
  title: "Contacto — Ventas",
  fields: [
    { id: "name", type: "text", label: "Name", required: true, maxLength: 40 },
    { id: "email", type: "email", label: "Email", required: true },
    {
      id: "topic",
      type: "select",
      label: "Topic",
      options: [
        { value: "sales", label: "Sales" },
        { value: "support", label: "Support" },
      ],
    },
    { id: "news", type: "checkbox", label: "Send me news" },
  ],
  consent: { text: "I agree to the privacy policy" },
  successMessage: "Thanks, we will write back.",
  ...overrides,
});

async function site(mail?: MailTransport) {
  const env: Record<string, string> = { CMS_ENCRYPTION_KEY: randomBytes(32).toString("base64") };
  if (mail !== undefined) {
    const folder = testFolder();
    writeFileSync(
      join(folder, "cms.config.ts"),
      `export default ${JSON.stringify({
        mail: {
          transport: "smtp",
          host: "smtp.example.com",
          from: { address: "site@example.com" },
        },
      })};\n`,
    );
    env["CMS_SITE_DIR"] = folder;
  }
  // An encryption key, so the plugin keeps its webhook secret.
  const server = await bootTestServer(env, { jobPollMs: 20, ...(mail && { mailTransport: mail }) });
  const admin = await signInAdmin(server);
  return { server, admin };
}

async function createForm(admin: Client, overrides: Record<string, unknown> = {}) {
  const created = await admin.post<Form>(`${BASE}/forms`, contact(overrides));
  expect(created.status).toBe(201);
  return created.body;
}

/** A plain HTML form sent from a page of the site. */
const sendPlain = (
  server: Awaited<ReturnType<typeof site>>["server"],
  fields: Record<string, string>,
) =>
  server.app.request(SUBMIT, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: SITE,
      referer: `${SITE}/contact`,
    },
    body: new URLSearchParams(fields).toString(),
  });

describe("the bundled forms plugin", () => {
  it("lets only admins manage forms and read submissions", async () => {
    const { server, admin } = await site();
    const editor = await signInAs(server, "editor");
    expect((await editor.get(`${BASE}/forms`)).status).toBe(403);
    expect((await editor.post(`${BASE}/forms`, contact())).status).toBe(403);
    const form = await createForm(admin);
    expect((await editor.get(`${BASE}/forms/${form.id}/submissions`)).status).toBe(403);
    expect((await editor.get(`${BASE}/forms/${form.id}/export`)).status).toBe(403);
    // Who edits pages chooses a form for a block: its id and title, nothing more.
    expect((await editor.get(`${BASE}/form-choices`)).body).toEqual({
      items: [{ id: form.id, title: "Contacto — Ventas", enabled: true }],
    });
    const member = await signInAs(server, "member");
    expect((await member.get(`${BASE}/form-choices`)).status).toBe(403);
    // Every answer of its routes is no-store: submissions are personal data.
    const listed = await server.app.request(`${BASE}/forms/${form.id}/submissions`, {
      headers: { cookie: admin.cookie ?? "" },
    });
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("no-store");
    // Not a form's id: the same 404 as a form that does not exist.
    expect((await admin.get(`${BASE}/forms/not-a-uuid`)).status).toBe(400);
    expect((await admin.get(`${BASE}/forms/0193b5c2-6f1a-7c3e-9a2b-1d4e5f607182`)).status).toBe(
      404,
    );
  });

  it("takes a submission checked against the stored form, with its consent, and shows its message", async () => {
    const { server, admin } = await site();
    const form = await createForm(admin);
    const valid = {
      form: form.id,
      name: "Ana",
      email: "ana@example.com",
      topic: "sales",
      news: "on",
      consent: "on",
      cms_website: "",
    };
    const sent = await sendPlain(server, valid);
    expect([sent.status, sent.headers.get("location"), sent.headers.get("cache-control")]).toEqual([
      303,
      `/contact#cms-form-${form.id}-sent`,
      "no-store",
    ]);
    // An option the form does not have, a consent not given: refused by the server.
    const option = await sendPlain(server, { ...valid, topic: "hacking" });
    expect(option.status).toBe(400);
    expect(await option.text()).toContain("<strong>Topic</strong>");
    const noConsent = await sendPlain(server, { ...valid, consent: "" });
    expect(noConsent.status).toBe(400);
    expect(await noConsent.text()).toContain("<strong>I agree to the privacy policy</strong>");
    // Another form's id, or none: the same 404 as an unknown form.
    expect((await sendPlain(server, { ...valid, form: "nope" })).status).toBe(404);

    const list = await admin.get<{ items: Record<string, unknown>[] }>(
      `${BASE}/forms/${form.id}/submissions`,
    );
    expect(list.body.items).toEqual([
      {
        id: expect.any(String),
        form: form.id,
        at: expect.any(String),
        data: { name: "Ana", email: "ana@example.com", topic: "sales", news: true },
        fields: [
          { id: "name", label: "Name", type: "text" },
          { id: "email", label: "Email", type: "email" },
          { id: "topic", label: "Topic", type: "select" },
          { id: "news", label: "Send me news", type: "checkbox" },
        ],
        consent: { text: "I agree to the privacy policy", at: list.body.items[0]?.["at"] },
      },
    ]);
  });

  it("emails a submission to the form's addresses through the core's queue (ADR 0059)", async () => {
    const sent: MailEnvelope[] = [];
    const { server, admin } = await site({ send: async (envelope) => void sent.push(envelope) });
    const form = await createForm(admin, {
      notify: ["owner@example.com"],
      replyTo: "email",
    });
    const valid = {
      form: form.id,
      name: "Ana",
      email: "ana@example.com",
      topic: "sales",
      consent: "on",
      cms_website: "",
    };
    expect((await sendPlain(server, valid)).status).toBe(303);
    // The honeypot's drop answers the same, and sends nothing.
    expect((await sendPlain(server, { ...valid, cms_website: "spam" })).status).toBe(303);
    for (let i = 0; i < 200 && sent.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toEqual([
      {
        from: { address: "site@example.com", name: expect.any(String) },
        to: ["owner@example.com"],
        replyTo: "ana@example.com",
        subject: "New submission: Contacto — Ventas",
        text:
          "Name:\nAna\n\nEmail:\nana@example.com\n\nTopic:\nSales\n\nSend me news:\nNo\n\n" +
          "I agree to the privacy policy\nAccepted\n",
      },
    ]);
  });

  it("stores a submission without a mail server, and says so in System", async () => {
    const { server, admin } = await site();
    const form = await createForm(admin, { notify: ["owner@example.com"] });
    const sent = await sendPlain(server, {
      form: form.id,
      name: "Ana",
      email: "ana@example.com",
      consent: "on",
      cms_website: "",
    });
    expect(sent.status).toBe(303);
    expect((await admin.get<Form>(`${BASE}/forms/${form.id}`)).body.submissions).toBe(1);
    const status = await admin.get<SystemStatusResponse>("/api/system/status");
    expect(status.body.notices.map((notice) => notice.code)).toContain("mail_unconfigured");
  });

  it("sends to a published entry as its success page, never off the site", async () => {
    const { server, admin } = await site();
    // A URL is not an entry: refused when the form is saved.
    const offSite = await admin.post(
      `${BASE}/forms`,
      contact({ successEntry: "https://evil.test" }),
    );
    expect(offSite.status).toBe(400);

    const thanks = await admin.post<EntryResponse>(PAGES, {
      values: { title: "Thanks" },
      status: "published",
    });
    const form = await createForm(admin, { successEntry: thanks.body.id });
    // The admin sees where it sends.
    expect(
      (await admin.get<{ successPath: string | null }>(`${BASE}/forms/${form.id}`)).body
        .successPath,
    ).toBe(`/${thanks.body.slug}`);
    const fields = { form: form.id, name: "Ana", email: "ana@example.com", consent: "on" };
    const sent = await sendPlain(server, fields);
    expect(sent.headers.get("location")).toBe(`/${thanks.body.slug}`);
    // No longer published (trashed): its message, on the page it came from.
    expect((await admin.post(`${PAGES}/${thanks.body.id}/trash`)).status).toBe(200);
    expect(
      (await admin.get<{ successPath: string | null }>(`${BASE}/forms/${form.id}`)).body
        .successPath,
    ).toBeNull();
    expect((await sendPlain(server, fields)).headers.get("location")).toBe(
      `/contact#cms-form-${form.id}-sent`,
    );
  });

  it("shows a form in a page's block, and nothing once it is deleted", async () => {
    const { server, admin } = await site();
    const form = await createForm(admin);
    const page = await admin.post<EntryResponse>(PAGES, {
      values: {
        title: "Contact",
        body: {
          type: "doc",
          version: 1,
          content: [{ type: "forms/form", attrs: { form: form.id } }],
        },
      },
      status: "published",
    });
    const html = await (await server.app.request(`/${page.body.slug}`)).text();
    expect(html).toContain(`<form class="cms-form" method="post" action="${SUBMIT}"`);
    expect(html).toContain('class="cms-honeypot"');
    // Its stylesheet, only where a form shows.
    expect(html).toMatch(
      /<link rel="stylesheet" href="\/assets\/plugin\/[a-z0-9_]+\/[0-9a-f]+\/styles\.css"/,
    );

    expect((await admin.delete(`${BASE}/forms/${form.id}`)).body).toEqual({
      status: "deleted",
      submissions: 0,
    });
    const after = await (await server.app.request(`/${page.body.slug}`)).text();
    expect(after).not.toContain("cms-form");
  });

  it("deletes a form with submissions, or all of them, only after a dry run with their number", async () => {
    const { server, admin } = await site();
    const form = await createForm(admin);
    for (const name of ["Ana", "Luis"]) {
      await sendPlain(server, { form: form.id, name, email: "a@b.co", consent: "on" });
    }
    const [one] = (
      await admin.get<{ items: { id: string }[] }>(`${BASE}/forms/${form.id}/submissions`)
    ).body.items;
    expect((await admin.delete(`${BASE}/forms/${form.id}/submissions/${one?.id}`)).status).toBe(
      204,
    );
    const other = await createForm(admin);
    // A submission is deleted under its own form only.
    expect((await admin.delete(`${BASE}/forms/${other.id}/submissions/${one?.id}`)).status).toBe(
      404,
    );
    await sendPlain(server, { form: form.id, name: "Eva", email: "a@b.co", consent: "on" });

    const all = `${BASE}/forms/${form.id}/submissions`;
    expect((await admin.delete(all)).body).toEqual({ status: "needsConfirmation", submissions: 2 });
    expect((await admin.get<Form>(`${BASE}/forms/${form.id}`)).body.submissions).toBe(2);
    expect((await admin.delete(`${BASE}/forms/${form.id}`)).body).toEqual({
      status: "needsConfirmation",
      submissions: 2,
    });
    expect((await admin.delete(`${all}?confirm=true`)).body).toEqual({
      status: "deleted",
      submissions: 2,
    });
    await sendPlain(server, { form: form.id, name: "Eva", email: "a@b.co", consent: "on" });
    expect((await admin.delete(`${BASE}/forms/${form.id}?confirm=true`)).body).toEqual({
      status: "deleted",
      submissions: 1,
    });
    expect((await admin.get(`${BASE}/forms/${form.id}`)).status).toBe(404);
  });

  it("exports a form's submissions as CSV: every field it had, formulas neutralized", async () => {
    const { server, admin } = await site();
    const form = await createForm(admin);
    await sendPlain(server, {
      form: form.id,
      name: '=HYPERLINK("http://evil.test")',
      email: "ana@example.com",
      topic: "support",
      consent: "on",
    });
    // An edit removes a field: its column stays, marked.
    const edited = await admin.put<Form>(`${BASE}/forms/${form.id}`, {
      definition: contact({ fields: contact().fields.slice(0, 2) }),
      expectedVersion: form.version,
    });
    expect(edited.status).toBe(200);
    // Two admins: the second one's stale version is refused.
    const stale = await admin.put(`${BASE}/forms/${form.id}`, {
      definition: contact(),
      expectedVersion: form.version,
    });
    expect(stale.status).toBe(409);

    const res = await server.app.request(`${BASE}/forms/${form.id}/export`, {
      headers: { cookie: admin.cookie ?? "" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="contacto-ventas-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    // UTF-8 with a BOM, for Excel.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const [header, row] = new TextDecoder().decode(bytes.slice(3)).split("\r\n");
    expect(header).toBe(
      '"Submission","Submitted at","Name","Email","Topic (removed)","Send me news (removed)","Consent given at","Consent text"',
    );
    expect(row).toContain(
      `"'=HYPERLINK(""http://evil.test"")","ana@example.com","support","false"`,
    );
    expect(row).toContain('"I agree to the privacy policy"');
  });

  it("keeps its webhook secret encrypted, shows it to admins, and queues a delivery only with an address", async () => {
    const { server, admin } = await site();
    const shown = await admin.get<{ secret: string | null; source: string | null }>(
      `${BASE}/webhook-secret`,
    );
    expect(shown.body).toEqual({
      secret: expect.stringMatching(/^[0-9a-f]{64}$/),
      source: "encrypted",
    });
    // Never in the settings' list.
    const settings = await admin.get("/api/settings");
    expect(JSON.stringify(settings.body)).not.toContain(shown.body.secret);
    // A new one only when confirmed.
    expect((await admin.post(`${BASE}/webhook-secret`, {})).status).toBe(400);
    const made = await admin.post<{ secret: string }>(`${BASE}/webhook-secret`, { confirm: true });
    expect(made.body.secret).not.toBe(shown.body.secret);
    expect((await admin.get<{ secret: string }>(`${BASE}/webhook-secret`)).body.secret).toBe(
      made.body.secret,
    );

    const form = await createForm(admin);
    const fields = { form: form.id, name: "Ana", email: "ana@example.com", consent: "on" };
    await sendPlain(server, fields);
    const jobs = async () =>
      (
        await admin.get<{ items: { plugin: string; name: string }[] }>("/api/system/jobs")
      ).body.items.filter(
        (job) => job.plugin === "@coreleaf/plugin-forms" && job.name === "webhook",
      );
    expect(await jobs()).toEqual([]);
    // Only an https: address on a plain host.
    const key = "plugin.@coreleaf/plugin-forms.webhookUrl";
    expect(
      (await admin.put("/api/settings", { values: { [key]: "http://hooks.example.org/x" } }))
        .status,
    ).toBe(400);
    expect(
      (await admin.put("/api/settings", { values: { [key]: "https://127.0.0.1/x" } })).status,
    ).toBe(400);
    expect(
      (await admin.put("/api/settings", { values: { [key]: "https://hooks.example.org/forms" } }))
        .status,
    ).toBe(200);
    await sendPlain(server, fields);
    expect(await jobs()).toHaveLength(1);
  });

  it("leaves submissions out of the config export", async () => {
    const { server, admin } = await site();
    const form = await createForm(admin);
    await sendPlain(server, {
      form: form.id,
      name: "Submitter Zyx",
      email: "zyx@example.com",
      consent: "on",
    });
    expect((await admin.post("/api/config/export")).status).toBe(200);
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : [path];
      });
    const exported = files(server.configDir)
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    expect(exported).not.toContain("Submitter Zyx");
    expect(exported).not.toContain("zyx@example.com");
  });
});

/** A site whose Liquid layout shows the "footer" singleton's rich text on every page. */
async function footerSite() {
  const folder = testFolder();
  const theme: Record<string, string> = {
    "package.json": JSON.stringify({ name: "theme-footer", version: "1.0.0" }),
    "theme.json": JSON.stringify({ engines: { cms: ">=0.1.0" } }),
    "layout.liquid":
      '{% data %}{ "footer": { "singleton": "footer" } }{% enddata %}<main>{{ content }}</main><footer>{{ footer.fields.note }}</footer>',
    "templates/index.liquid": "<h1>{{ page.title }}</h1>{{ page.body }}",
  };
  for (const [path, text] of Object.entries(theme)) {
    mkdirSync(dirname(join(folder, "theme", path)), { recursive: true });
    writeFileSync(join(folder, "theme", path), text);
  }
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({
      themes: ["./theme"],
      settings: { "theme.active": "theme-footer" },
    })};\n`,
  );
  const server = await bootTestServer({
    CMS_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    CMS_SITE_DIR: folder,
  });
  const admin = await signInAdmin(server);
  await server.registry.singletons.create(
    {
      slug: "footer",
      label: "Footer",
      fields: [{ name: "note", label: "Note", type: "richText" }],
    },
    { actor: SYSTEM_ACTOR },
  );
  return { server, admin };
}

const body = (...content: unknown[]) => ({ type: "doc", version: 1, content });

describe("a form in content every page shows (ADR 0036, amended)", () => {
  it("shows the same form in the page and in the footer with ids of its own, and a plain one comes back to the one sent", async () => {
    const { server, admin } = await footerSite();
    const form = await createForm(admin);
    const block = { type: "forms/form", attrs: { form: form.id } };
    expect(
      (await admin.request("PUT", "/api/singletons/footer", { values: { note: body(block) } }))
        .status,
    ).toBe(200);
    const page = await admin.post<EntryResponse>(PAGES, {
      values: { title: "Contact", body: body(block) },
      status: "published",
    });
    const html = await (await server.app.request(`/${page.body.slug}`)).text();
    expect(html.match(/<form class="cms-form"/g)).toHaveLength(2);
    // No id twice on the page; the second showing says which it is.
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([`cms-form-${form.id}-sent`, `cms-form-${form.id}-2-sent`]),
    );
    expect(html).toContain('<input type="hidden" name="_appearance" value="2"/>');
    // Its stylesheet, once.
    expect(html.match(/\/assets\/plugin\/[a-z0-9_]+\/[0-9a-f]+\/styles\.css/g)).toHaveLength(1);

    const sent = await server.app.request(SUBMIT, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: SITE,
        referer: `${SITE}/${page.body.slug}`,
      },
      body: new URLSearchParams({
        form: form.id,
        _appearance: "2",
        name: "Ana",
        email: "ana@example.com",
        consent: "on",
        cms_website: "",
      }).toString(),
    });
    expect([sent.status, sent.headers.get("location")]).toEqual([
      303,
      `/${page.body.slug}#cms-form-${form.id}-2-sent`,
    ]);
    // What the showing was is not kept with the submission.
    const listed = await admin.get<{ items: { data: Record<string, unknown> }[] }>(
      `${BASE}/forms/${form.id}/submissions`,
    );
    expect(Object.keys(listed.body.items[0]?.data ?? {})).not.toContain("_appearance");
  });

  it("serves the footer's form from the cache, and an edit of the form reaches every page", async () => {
    const { server, admin } = await footerSite();
    const form = await createForm(admin);
    await admin.request("PUT", "/api/singletons/footer", {
      values: { note: body({ type: "forms/form", attrs: { form: form.id } }) },
    });
    const pages = [];
    for (const title of ["One", "Two"]) {
      const page = await admin.post<EntryResponse>(PAGES, {
        values: { title },
        status: "published",
      });
      pages.push(`/${page.body.slug}`);
    }
    const visit = async (path: string) => (await server.app.request(path)).text();
    for (const path of pages) expect(await visit(path)).toContain("Thanks, we will write back.");
    const { hits } = server.pageCache.stats();
    await visit(pages[0] ?? "");
    expect(server.pageCache.stats().hits).toBe(hits + 1);

    const edited = await admin.put(`${BASE}/forms/${form.id}`, {
      definition: contact({ successMessage: "Thank you, truly." }),
      expectedVersion: form.version,
    });
    expect(edited.status).toBe(200);
    for (const path of pages) expect(await visit(path)).toContain("Thank you, truly.");
  });

  it("brings a footer map's style, island and image origin to every page", async () => {
    const { server, admin } = await footerSite();
    const tiles = await admin.put("/api/settings", {
      values: {
        "plugin.@coreleaf/plugin-map.tileUrl": "https://tile.example.org/{z}/{x}/{y}.png",
        "plugin.@coreleaf/plugin-map.attribution": "© Example tiles",
      },
    });
    expect(tiles.status).toBe(200);

    const map = { type: "map/map", attrs: { place: { lat: 19.43, lng: -99.13 } } };
    await admin.request("PUT", "/api/singletons/footer", { values: { note: body(map) } });
    const page = await admin.post<EntryResponse>(PAGES, {
      values: { title: "About" },
      status: "published",
    });
    const res = await server.app.request(`/${page.body.slug}`);
    const html = await res.text();
    expect(html).toMatch(/<footer>.*data-cms-island="[^"]*map/s);
    expect(html).toMatch(/<script type="importmap">/);
    expect(html).toMatch(/\/assets\/plugin\/[a-z0-9_]+\/[0-9a-f]+\/styles\.css/);
    expect(res.headers.get("content-security-policy")).toContain("https://tile.example.org");
  });
});
