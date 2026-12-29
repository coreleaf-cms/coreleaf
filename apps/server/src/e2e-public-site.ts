// A site for the end-to-end test of the public pipeline's CSP (ADR 0029),
// with a test theme package written next to its `cms.config.ts`. Not part of
// the build: run it from source with `node --conditions=development
// src/e2e-public-site.ts`, with the server's variables.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_ACTOR } from "@coreleaf/core";
import { createBaseContentRegistry } from "@coreleaf/schema";
import { serve } from "@hono/node-server";
import { createServer } from "./boot.ts";
import { loadConfig } from "./config.ts";
import { writeTestTheme } from "./public/fixture-theme.ts";

const config = loadConfig(process.env);
const site = config.CMS_SITE_DIR;
const theme = writeTestTheme(join(site, "theme"), {
  templates: ["index", "404", "single", "page"],
  namedTemplates: { pages: ["wide"] },
});
// A second theme with a color token, for Appearance (phase 3 step 2e).
writeTestTheme(join(site, "alt"), {
  name: "theme-alt",
  templates: ["index", "404", "single", "page"],
  manifest: { tokens: { colors: { primary: "#112233" } } },
});
writeFileSync(
  config.CMS_CONFIG_FILE,
  `export default ${JSON.stringify({ themes: ["./theme", "./alt"] })};\n`,
);

// A node no component renders, as a removed plugin's block would be: System counts it.
const content = createBaseContentRegistry();
content.registerNode({ name: "callout", group: "block", content: "inline*" });
const cms = await createServer(config, { content });
// Stored, not set in cms.config.ts: Appearance can change it.
await cms.settings.update({ "theme.active": theme }, { actor: SYSTEM_ACTOR });
await cms.entries.create(
  "posts",
  { values: { title: "Hello" }, slug: "hello", status: "published" },
  { actor: SYSTEM_ACTOR },
);
await cms.entries.create(
  "posts",
  {
    values: {
      title: "Callout",
      body: {
        type: "doc",
        version: 1,
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Before the callout." }] },
          { type: "callout", content: [{ type: "text", text: "Not shown" }] },
        ],
      },
    },
    slug: "callout",
    status: "published",
  },
  { actor: SYSTEM_ACTOR },
);
await cms.entries.create(
  "pages",
  { values: { title: "About" }, slug: "about", status: "published" },
  { actor: SYSTEM_ACTOR },
);

serve({ fetch: cms.app.fetch, port: config.PORT }, (info) => {
  console.log(`Public end-to-end site listening on http://localhost:${info.port}`);
});
