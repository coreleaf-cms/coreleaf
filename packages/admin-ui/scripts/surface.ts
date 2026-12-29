// The public surface of @coreleaf/admin-ui (the admin's redesign, R-0): every
// declaration of the files its index exports from, as `tsc` emits it. Plugins
// already built use these components and their props, so a removal or a change
// is a breaking change; an addition is allowed (the owner, 2026-12-21).
//
//   node scripts/surface.ts           checks the surface against surface.snapshot.json
//   node scripts/surface.ts --update  adds new declarations; never changes nor removes one
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

const PACKAGE = join(import.meta.dirname, "..");
export const SNAPSHOT = join(PACKAGE, "surface.snapshot.json");
const TSC = join(
  dirname(createRequire(join(PACKAGE, "package.json")).resolve("typescript/package.json")),
  "bin/tsc",
);

const START = /^(export |declare |type |interface |const |function |class )/;
const NAME = /\b(?:function|const|let|type|interface|class|enum|namespace)\s+([\w$]+)/;

/** The top-level declarations of a declaration file, by name, imports and markers left out. */
export function declarations(text: string): Map<string, string> {
  const found = new Map<string, string>();
  let current: string[] | null = null;
  const close = () => {
    if (current === null) return;
    const statement = current.join("\n").trimEnd();
    const name = NAME.exec(statement)?.[1];
    if (name !== undefined) found.set(name, statement);
    current = null;
  };
  // Comments are documentation, not surface: editing one is never a breaking change.
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/(?!# sourceMappingURL).*$/gm, "");
  for (const line of code.split("\n")) {
    if (line.trim() === "") continue;
    if (/^(import |export \{\s*\};?$|export \{\};|\/\/# sourceMappingURL)/.test(line)) {
      close();
      continue;
    }
    if (START.test(line) && !line.startsWith("export {") && !line.startsWith("export type {")) {
      close();
      current = [line];
    } else if (current !== null) {
      current.push(line);
    }
  }
  close();
  return found;
}

/** The surface of a folder of emitted declarations: `file#name` to its text. */
export function surfaceOf(folder: string): Record<string, string> {
  const surface: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".d.ts") && name !== "index.d.ts") {
        const file = relative(folder, path).replace(/\.d\.ts$/, "");
        for (const [declared, text] of declarations(readFileSync(path, "utf8"))) {
          surface[`${file}#${declared}`] = text;
        }
      }
    }
  };
  walk(folder);
  return surface;
}

/** What a surface removes or changes from the snapshot; additions are not problems. */
/** The keys of a catalog's declaration (`readonly key: "text"`): its texts may change, its keys may not go. */
const catalogKeys = (text: string) =>
  new Set([...text.matchAll(/readonly\s+("[^"]+"|[\w$]+)\s*:/g)].map((match) => match[1]));

/** Catalogs: plugins use their keys, never their English texts. */
const CATALOGS = new Set(["messages#uiMessages"]);

export function surfaceProblems(
  snapshot: Record<string, string>,
  current: Record<string, string>,
): string[] {
  const problems: string[] = [];
  for (const [key, text] of Object.entries(snapshot)) {
    const now = current[key];
    if (now === undefined) problems.push(`${key} was removed`);
    else if (CATALOGS.has(key)) {
      const gone = [...catalogKeys(text)].filter((name) => !catalogKeys(now).has(name));
      if (gone.length > 0) problems.push(`${key} lost the keys ${gone.join(", ")}`);
    } else if (current[key] !== text)
      problems.push(`${key} changed:\n--- was\n${text}\n--- is\n${current[key]}`);
  }
  return problems;
}

/** Emits the package's declarations to a temporary folder and reads its surface. */
export function emitSurface(): Record<string, string> {
  const out = mkdtempSync(join(tmpdir(), "cms-admin-ui-surface-"));
  try {
    const tsc = spawnSync(
      process.execPath,
      [
        TSC,
        "-p",
        "tsconfig.build.json",
        "--emitDeclarationOnly",
        "--declarationMap",
        "false",
        "--outDir",
        out,
      ],
      { cwd: PACKAGE, encoding: "utf8" },
    );
    if (tsc.status !== 0) throw new Error(`tsc failed:\n${tsc.stdout}${tsc.stderr}`);
    return surfaceOf(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Record<string, string>;
  const current = emitSurface();
  const problems = surfaceProblems(snapshot, current);
  if (problems.length > 0) {
    console.error(
      `@coreleaf/admin-ui's public surface changed (a breaking change for built plugins):\n\n${problems.join("\n\n")}`,
    );
    process.exit(1);
  }
  const added = Object.keys(current).filter((key) => !(key in snapshot));
  if (process.argv.includes("--update") && added.length > 0) {
    const next = { ...snapshot };
    for (const key of added) next[key] = current[key] as string;
    const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(SNAPSHOT, `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`Added to the surface: ${added.join(", ")}`);
  } else if (added.length > 0) {
    console.log(
      `New in the surface, not in the snapshot yet (run with --update): ${added.join(", ")}`,
    );
  } else {
    console.log("admin-ui's surface: unchanged");
  }
}
