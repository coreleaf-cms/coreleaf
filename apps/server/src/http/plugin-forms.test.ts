import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bootTestServer, SITE, signInAdmin, testFolder } from "../test-helpers.ts";

/** A plugin with a contact form (ADR 0040), and one with an antispam hook. */
function formsPlugin(dir: string, outbox: string, reads = join(dir, "reads.txt")) {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@acme/contact", version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: "@acme/contact",
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Contact" },
      permissions: { "forms:public": true },
    }),
  );
  const zod = JSON.stringify(import.meta.resolve("zod"));
  writeFileSync(
    join(dir, "dist", "index.js"),
    `import { appendFileSync } from "node:fs";
import { z } from ${zod};
export default {
  forms: [
    { name: "contact", summary: "Contact", maxBytes: 300, rateLimit: { max: 8, windowMs: 60000 },
      fields: z.object({ email: z.email(), message: z.string().min(1).max(100), topics: z.array(z.string()).optional() }),
      handler: ({ fields, user }) => {
        appendFileSync(${JSON.stringify(outbox)}, JSON.stringify({ ...fields, user: user?.role ?? null }) + "\\n");
        return fields.message === "json" ? { body: { received: true } } : { redirect: "/thanks" };
      } },
    { name: "stored", summary: "Forms stored as data", maxBytes: 30000, rateLimit: { max: 20, windowMs: 60000 },
      fields: ({ fields }) => {
        appendFileSync(${JSON.stringify(reads)}, String(fields.form) + "\\n");
        if (fields.form === "boom") throw new Error("Database down");
        if (fields.form === "wide") return { schema: z.object(Object.fromEntries(Array.from({ length: 51 }, (_, i) => ["f" + i, z.string().optional()]))) };
        if (fields.form !== "f1") return null;
        return {
          schema: z.strictObject({ form: z.literal("f1"), name: z.string().min(1).max(20), note: z.string().max(20000).optional() }),
          labels: { name: "Your <b>name</b>" },
          accepted: { body: { stored: true }, fragment: "form-f1-sent" },
        };
      },
      handler: ({ fields }) => {
        appendFileSync(${JSON.stringify(outbox)}, JSON.stringify({ ...fields, user: null }) + "\\n");
        return { body: { stored: true }, fragment: "form-f1-sent" };
      } },
  ],
  antispam: ({ fields }) => {
    if (fields.message === "boom") throw new Error("antispam down");
    return String(fields.message ?? "").includes("casino");
  },
};
`,
  );
}

async function site() {
  const folder = testFolder();
  const outbox = join(folder, "outbox.txt");
  writeFileSync(outbox, "");
  const reads = join(folder, "reads.txt");
  writeFileSync(reads, "");
  formsPlugin(join(folder, "contact"), outbox, reads);
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./contact"] } })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  const admin = await signInAdmin(server);
  const body = { plugin: "@acme/contact" };
  await admin.post("/api/plugins/install", body);
  await admin.post("/api/plugins/approve", body);
  await admin.post("/api/plugins/activate", body);
  const sent = () =>
    readFileSync(outbox, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { message?: unknown; user?: unknown });
  /** The forms the stored form's function was asked for, in order. */
  const read = () =>
    readFileSync(reads, "utf8")
      .split("\n")
      .filter((line) => line !== "");
  return { server, admin, sent, read };
}

const PATH = "/api/forms/@acme/contact/contact";
const STORED = "/api/forms/@acme/contact/stored";
const form = (fields: Record<string, string | string[]>) => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    for (const one of Array.isArray(value) ? value : [value]) params.append(name, one);
  }
  return params.toString();
};

describe("plugins' public forms (ADR 0040)", () => {
  it("take a plain HTML form from the site, check it and redirect", async () => {
    const { server, sent } = await site();
    const post = (body: string, headers: Record<string, string> = { origin: SITE }) =>
      server.app.request(PATH, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
        body,
      });

    const ok = await post(
      form({ email: "ana@example.com", message: "Hi", topics: ["a", "b"], cms_website: "" }),
    );
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/thanks");
    // Sec-Fetch-Site from the browser is enough when there is no Origin.
    const sameSite = await post(form({ email: "ana@example.com", message: "Again" }), {
      "sec-fetch-site": "same-origin",
    });
    expect(sameSite.status).toBe(303);
    expect(sent()).toEqual([
      { email: "ana@example.com", message: "Hi", topics: ["a", "b"], user: null },
      { email: "ana@example.com", message: "Again", user: null },
    ]);

    // Not from the site, or not saying where from: refused.
    expect(
      (await post(form({ email: "a@b.co", message: "x" }), { origin: "https://evil.test" })).status,
    ).toBe(403);
    expect(
      (await post(form({ email: "a@b.co", message: "x" }), { "sec-fetch-site": "cross-site" }))
        .status,
    ).toBe(403);
    expect((await post(form({ email: "a@b.co", message: "x" }), {})).status).toBe(403);

    // Without a success URL, back to the page it came from (post/redirect/get),
    // and a honeypot's catch looks the same.
    const referer = { origin: SITE, referer: `${SITE}/contact?from=menu` };
    const back = await post(form({ email: "ana@example.com", message: "json" }), referer);
    expect([back.status, back.headers.get("location")]).toEqual([303, "/contact?from=menu"]);
    const bot = await post(
      form({ email: "b@spam.test", message: "x", cms_website: "spam" }),
      referer,
    );
    expect([bot.status, bot.headers.get("location")]).toEqual([303, "/contact?from=menu"]);
    const elsewhere = await post(form({ email: "ana@example.com", message: "json" }), {
      origin: SITE,
      referer: "https://evil.test/page",
    });
    expect(elsewhere.headers.get("location")).toBe("/");

    // Its fields: a plain form gets the core's page, never the values sent back.
    const bad = await post(form({ email: "nope@", message: "x" }), referer);
    expect(bad.status).toBe(400);
    expect(bad.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(bad.headers.get("cache-control")).toBe("no-store");
    const page = await bad.text();
    expect(page).toContain("<li><strong>email</strong>: It does not have the right format.</li>");
    expect(page).not.toContain("nope@");
    expect(page).toContain('<a href="/contact?from=menu" data-cms-back>Back to the form</a>');
    // JSON asks for JSON: the problems, located in the body.
    const json = await server.app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", origin: SITE },
      body: JSON.stringify({ email: "nope", message: "x" }),
    });
    expect(json.headers.get("cache-control")).toBe("no-store");
    const issues = ((await json.json()) as { error: { issues: { path: string[] }[] } }).error
      .issues;
    expect(issues.map((issue) => issue.path)).toEqual([["body", "email"]]);
    // Its size.
    const large = await post(form({ email: "a@b.co", message: "x".repeat(400) }));
    expect(large.status).toBe(413);
    expect(await large.text()).toContain("The form is too large.");
    expect(sent()).toHaveLength(4);
  });

  it("answer a plain form they refuse with the core's page, in the site's language, under the public CSP", async () => {
    const { server, admin } = await site();
    await admin.put("/api/settings", { values: { defaultLocale: "es", enabledLocales: ["es"] } });
    const res = await server.app.request(STORED, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: SITE },
      body: form({ form: "f1", name: "" }),
    });
    expect(res.status).toBe(400);
    const policy = res.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("style-src 'self';");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const html = await res.text();
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("<title>El formulario no se envió</title>");
    // The label the form gives, escaped; the site's stylesheets; one script, a file of the core.
    expect(html).toContain(
      "<li><strong>Your &lt;b>name&lt;/b></strong>: Está vacío o es demasiado corto.</li>",
    );
    expect(html).toMatch(
      /<link rel="stylesheet" href="\/assets\/site\/tokens\.[0-9a-f]{16}\.css"\/>/,
    );
    expect(html.match(/<script/g)).toHaveLength(1);
    const script = /<script type="module" src="([^"]+)"><\/script>/.exec(html)?.[1] ?? "";
    expect(script).toMatch(/^\/assets\/core\/[0-9a-f]{16}\/form-back\.js$/);
    expect((await server.app.request(script)).status).toBe(200);
    // Without a referer, the link goes to the home page.
    expect(html).toContain('<a href="/" data-cms-back>Volver al formulario</a>');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it("read a stored form's fields only after the core's checks, and answer its absence as an unknown form", async () => {
    const { server, sent, read } = await site();
    const post = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
      server.app.request(STORED, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          origin: SITE,
          ...headers,
        },
        body: JSON.stringify(fields),
      });

    const ok = await post({ form: "f1", name: "Ana" });
    expect([ok.status, await ok.json()]).toEqual([200, { stored: true }]);
    expect(sent()).toEqual([{ form: "f1", name: "Ana", user: null }]);
    // Checked against what the plugin stored, never against what was sent.
    const extra = await post({ form: "f1", name: "Ana", admin: "yes" });
    expect(extra.status).toBe(400);

    // Refused by the core's checks: the plugin's function never runs.
    expect((await post({ form: "f1", name: "x" }, { origin: "https://evil.test" })).status).toBe(
      403,
    );
    const big = await server.app.request(STORED, {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE },
      body: JSON.stringify({ form: "f1", name: "x".repeat(40_000) }),
    });
    expect(big.status).toBe(413);
    // A value longer than the core's bound, before the function too.
    const long = await post({ form: "f1", name: "Ana", note: "x".repeat(10_001) });
    expect(long.status).toBe(400);
    expect(((await long.json()) as { error: { issues: unknown[] } }).error.issues).toEqual([
      { path: ["body", "note"], message: "At most 10000 characters", code: "too_big" },
    ]);
    expect(read()).toEqual(["f1", "f1"]);

    // No such form: the same 404 as a form the plugin does not have.
    const missing = await post({ form: "gone", name: "Ana" });
    const unknown = await server.app.request("/api/forms/@acme/contact/nope", {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE },
      body: "{}",
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: { code: "not_found", message: `No form ${STORED}` },
    });
    expect(unknown.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    // More fields than a form may have: the plugin's fault, a 500.
    expect((await post({ form: "wide" })).status).toBe(500);
    expect(sent()).toHaveLength(1);
  });

  it("count a stored form's failing function toward its plugin's circuit breaker", async () => {
    const { server, read } = await site();
    const post = () =>
      server.app.request(STORED, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", origin: SITE },
        body: JSON.stringify({ form: "boom" }),
      });
    for (let i = 0; i < 5; i += 1) expect((await post()).status).toBe(500);
    expect(read()).toHaveLength(5);
    // Five failures in ten minutes: the breaker trips, and the function no longer runs.
    expect((await post()).status).toBe(500);
    expect(read()).toHaveLength(5);
  });

  it("drop the honeypot's and the antispam's catches quietly, and let a failing antispam through", async () => {
    const { server, sent } = await site();
    const post = (body: unknown) =>
      server.app.request(PATH, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", origin: SITE },
        body: JSON.stringify(body),
      });
    expect(
      (await post({ email: "bot@spam.test", message: "Hi", cms_website: "http://spam" })).status,
    ).toBe(204);
    expect((await post({ email: "bot@spam.test", message: "Win at the casino" })).status).toBe(204);
    expect(sent()).toEqual([]);
    const answered = await post({ email: "ana@example.com", message: "json" });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toEqual({ received: true });
    expect((await post({ email: "ana@example.com", message: "boom" })).status).toBe(204);
    expect(sent().map((one) => one.message)).toEqual(["json", "boom"]);
    expect((await post(["not", "an", "object"])).status).toBe(400);
  });

  it("answer a stored form's dropped submission as an accepted one, and count it in System", async () => {
    const { server, admin, sent, read } = await site();
    const post = (body: Record<string, string>, json: boolean) =>
      server.app.request(STORED, {
        method: "POST",
        headers: json
          ? { "content-type": "application/json", accept: "application/json", origin: SITE }
          : {
              "content-type": "application/x-www-form-urlencoded",
              origin: SITE,
              referer: `${SITE}/contact`,
            },
        body: json ? JSON.stringify(body) : form(body),
      });
    const answer = async (res: Response) => [
      res.status,
      res.headers.get("location"),
      res.headers.get("cache-control"),
      res.status === 200 ? await res.json() : null,
    ];

    for (const json of [true, false]) {
      const accepted = await answer(await post({ form: "f1", name: "Ana" }, json));
      const caught = await answer(
        await post({ form: "f1", name: "Bot", cms_website: "http://spam" }, json),
      );
      expect(caught).toEqual(accepted);
    }
    expect(await answer(await post({ form: "f1", name: "Ana" }, false))).toEqual([
      303,
      "/contact#form-f1-sent",
      "no-store",
      null,
    ]);
    // The honeypot is checked once the form is known, so its answer is the form's.
    expect(read().filter((one) => one === "f1")).toHaveLength(5);
    expect(sent().map((one) => (one as { name?: string }).name)).toEqual(["Ana", "Ana", "Ana"]);

    // A form whose fields are a schema: its catches counted too.
    await server.app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", origin: SITE },
      body: JSON.stringify({ email: "bot@spam.test", message: "Win at the casino" }),
    });
    const status = await admin.get<{ formDrops: unknown[] }>("/api/system/status");
    expect(status.body.formDrops).toEqual([
      {
        plugin: "@acme/contact",
        form: "contact",
        honeypot: 0,
        antispam: 1,
        last: expect.any(String),
      },
      {
        plugin: "@acme/contact",
        form: "stored",
        honeypot: 2,
        antispam: 0,
        last: expect.any(String),
      },
    ]);
  });

  it("limit the submissions of an address, and know who is signed in", async () => {
    const { server, admin, sent } = await site();
    const created = await admin.request(
      "POST",
      PATH,
      { email: "admin@example.com", message: "json" },
      { accept: "application/json" },
    );
    expect(created.status).toBe(200);
    expect(sent()[0]?.user).toBe("admin");
    for (let i = 1; i < 8; i += 1) {
      const res = await server.app.request(PATH, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", origin: SITE },
        body: JSON.stringify({ email: "a@b.co", message: "json" }),
      });
      expect(res.status).toBe(200);
    }
    const limited = await server.app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE },
      body: JSON.stringify({ email: "a@b.co", message: "json" }),
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
  });
});
