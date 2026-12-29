// `pnpm dev` for the server (phase 3 task 4): the server in Node's watch
// mode, which restarts it when its code or a package it imports from source
// changes. A theme is files (ADR 0058): the server itself watches the local
// themes in development and reloads the active one, so a change to a
// template, a style or a locale needs no restart. Not part of the build.
//
// The site is the repository's development site, `sites/dev`, unless
// CMS_SITE_DIR names another folder, relative to the repository's root
// (ADR 0061): the server reads its `.env` and writes its data there, never in
// its own folder. Other local sites go in `sites/`, which git ignores.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const SERVER = ["--conditions=development", "--watch", "src/main.ts"];
const ROOT = resolve(import.meta.dirname, "../../..");
const site = resolve(ROOT, process.env["CMS_SITE_DIR"] || "sites/dev");

const child = spawn(process.execPath, SERVER, {
  stdio: "inherit",
  env: { ...process.env, CMS_SITE_DIR: site },
});
child.on("exit", (code) => process.exit(code ?? 1));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}
