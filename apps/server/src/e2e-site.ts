// A new site for the admin's end-to-end tests of the installer and the settings
// (ADR 0018, ADR 0024, ADR 0025). Not part of the build: run it from source with
// `node --conditions=development src/e2e-site.ts`, with the server's variables
// and without the first admin ones.
//
// The site has a secret setting, `smtp.password`, stored with another key than
// the one the installer creates, so the admin shows a secret it cannot read.
// The installer's link is written to `<CMS_DATA_DIR>/install-link.txt`.
//
// A plugin's hook fails on purpose for the System screen (D8 of phase 2 task
// 10): creating an entry titled "Break the hook" makes it throw a long error
// with HTML in it; five failures switch the plugin's hooks off. It lives only
// here: this file is not part of the build (`tsconfig.build.json`).
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { generateEncryptionKey, type SettingDefinition, SYSTEM_ACTOR } from "@coreleaf/core";
import { serve } from "@hono/node-server";
import { z } from "zod";
import { createServer, type Logger } from "./boot.ts";
import { loadConfig } from "./config.ts";

const SETTINGS: SettingDefinition[] = [
  { key: "smtp.password", schema: z.never(), secret: { required: false, env: "SMTP_PASSWORD" } },
];

const quiet: Logger = { info() {}, warn() {} };

// Store the secret with a key the site will not have.
const other = await createServer(
  loadConfig({ ...process.env, CMS_ENCRYPTION_KEY: generateEncryptionKey() }),
  { settings: SETTINGS, logger: quiet },
);
await other.settings.update({ "smtp.password": "an old password" }, { actor: SYSTEM_ACTOR });
await other.close();

const config = loadConfig(process.env);
const linkFile = join(config.CMS_DATA_DIR, "install-link.txt");
const cms = await createServer(config, {
  settings: SETTINGS,
  logger: {
    info: (message) => console.log(message),
    warn(message) {
      console.warn(message);
      const link = /\S+\/admin\/install#token=\S+/.exec(message)?.[0];
      if (link !== undefined) appendFileSync(linkFile, `${link}\n`, { mode: 0o600 });
    },
  },
});

const FAILING_TITLE = "Break the hook";
cms.hooks.hook(
  "entry:afterCreate",
  ({ entry }) => {
    if (entry.values["title"] !== FAILING_TITLE) return;
    throw new Error(`<img src=x onerror="alert(1)"> The mail server refused: ${"x".repeat(400)}`);
  },
  { owner: "e2e-failing-plugin" },
);

serve({ fetch: cms.app.fetch, port: config.PORT }, (info) => {
  console.log(`End-to-end site listening on http://localhost:${info.port}`);
});
