// The islands loader in a browser (ADR 0029, ADR 0058), on a page served by
// the test itself: the loader as the core serves it, Preact's module, and an
// island of each kind. A Liquid theme's island is mounted by its script; a
// plugin's is hydrated with Preact, which a page of theme islands never loads.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const ORIGIN = "http://islands.test";
const server = join(import.meta.dirname, "../../server");
const preact = createRequire(join(server, "package.json"))
  .resolve("preact")
  .replace(/\.js$/, ".mjs");

const FILES: Readonly<Record<string, string>> = {
  "/core/islands.js": readFileSync(join(server, "client/islands.js"), "utf8"),
  "/core/preact.mjs": readFileSync(preact, "utf8"),
  // A Liquid theme's island: a plain module that improves the server's HTML.
  "/theme/menu.js":
    "export default function menu(element, props) { element.querySelector('details').open = true; element.dataset.label = props.label; }\n",
  "/theme/gallery.js":
    "export default function gallery(element) { element.dataset.mounted = 'yes'; }\n",
  // A plugin's island: a Preact component, hydrated over its server HTML.
  "/plugin/counter.js": [
    'import { h, Component } from "preact";',
    "export default class Counter extends Component {",
    "  constructor(props) { super(props); this.state = { n: props.start }; }",
    "  render() { return h('button', { type: 'button', onClick: () => this.setState({ n: this.state.n + 1 }) }, 'Count ' + this.state.n); }",
    "}",
    "",
  ].join("\n"),
};

const IMPORT_MAP = JSON.stringify({
  imports: {
    preact: "/core/preact.mjs",
    "cms-island/menu": "/theme/menu.js",
    "cms-island/gallery": "/theme/gallery.js",
    "cms-island/notes-counter": "/plugin/counter.js",
  },
});

const page = (body: string) =>
  `<!doctype html><html><head><script type="importmap">${IMPORT_MAP}</script><script type="module" src="/core/islands.js"></script></head><body>${body}</body></html>`;

const MENU =
  '<div data-cms-island="menu" data-cms-mount data-cms-props="{&quot;label&quot;:&quot;Main&quot;}"><details><summary>Menu</summary><a href="/about">About</a></details></div>';
const GALLERY =
  '<div style="height:3000px"></div><div data-cms-island="gallery" data-cms-mount data-cms-props="{}" data-cms-load="visible"><p>Gallery</p></div>';
const COUNTER =
  '<div data-cms-island="notes-counter" data-cms-props="{&quot;start&quot;:2}"><button type="button">Count 2</button></div>';

async function serve(browserPage: Page, body: string): Promise<string[]> {
  const requested: string[] = [];
  await browserPage.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    requested.push(path);
    if (path === "/") {
      await route.fulfill({ contentType: "text/html", body: page(body) });
      return;
    }
    const file = FILES[path];
    await (file === undefined
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({ contentType: "text/javascript", body: file }));
  });
  return requested;
}

test("mounts a theme's island with its props, and never loads Preact for it", async ({
  page: browserPage,
}) => {
  const requested = await serve(browserPage, MENU);
  await browserPage.goto(`${ORIGIN}/`);
  const island = browserPage.locator('[data-cms-island="menu"]');
  await expect(island).toHaveAttribute("data-label", "Main");
  await expect(browserPage.getByRole("link", { name: "About" })).toBeVisible();
  expect(requested).toContain("/theme/menu.js");
  expect(requested).not.toContain("/core/preact.mjs");
});

test("mounts a waiting theme island only when it comes near the screen", async ({
  page: browserPage,
}) => {
  const requested = await serve(browserPage, GALLERY);
  await browserPage.goto(`${ORIGIN}/`);
  await browserPage.waitForTimeout(300);
  expect(requested).not.toContain("/theme/gallery.js");
  await browserPage.getByText("Gallery").scrollIntoViewIfNeeded();
  await expect(browserPage.locator('[data-cms-island="gallery"]')).toHaveAttribute(
    "data-mounted",
    "yes",
  );
});

test("hydrates a plugin's island with Preact, next to a theme's", async ({ page: browserPage }) => {
  const requested = await serve(browserPage, `${MENU}${COUNTER}`);
  await browserPage.goto(`${ORIGIN}/`);
  await expect(browserPage.locator('[data-cms-island="menu"]')).toHaveAttribute(
    "data-label",
    "Main",
  );
  const button = browserPage.getByRole("button", { name: "Count 2" });
  await expect(async () => {
    await button.click();
    await expect(browserPage.getByRole("button", { name: /Count [3-9]/ })).toBeVisible({
      timeout: 200,
    });
  }).toPass();
  expect(requested).toContain("/core/preact.mjs");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("a theme's island is still usable: its HTML works on its own", async ({
    page: browserPage,
  }) => {
    await serve(browserPage, MENU);
    await browserPage.goto(`${ORIGIN}/`);
    const about = browserPage.getByRole("link", { name: "About" });
    await expect(about).toBeHidden();
    await browserPage.getByText("Menu", { exact: true }).click();
    await expect(about).toBeVisible();
  });
});
