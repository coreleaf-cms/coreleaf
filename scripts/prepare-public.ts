// Prepares the public repository: `node scripts/prepare-public.ts <out folder>
// [--email <author email>]`. The private repository is never made public, so
// its history stays private: the public one is a new repository with one
// commit, written here from the files git tracks that the list of what may be
// public (`PUBLIC`) allows.
//
// Nothing is written to the out folder when a check finds anything:
// - gitleaks (`gitleaks dir`), for secrets;
// - forbidden terms, one per line in `.public-terms` at the root, which is
//   never tracked (it names what must not be public: clients, other projects,
//   private addresses), matched without case, spaces, hyphens or underscores:
//   `ExampleCorp` finds "example corp" and "Example-Corp" too;
// - addresses: emails outside the domains reserved for examples, local paths
//   (a home folder or a mounted volume on macOS, Linux or Windows) and public
//   IPs outside the ranges reserved for documentation;
// - images that carry metadata (EXIF, XMP, IPTC, GPS, comments);
// - relative Markdown links to a file that is not public.
//
// With `--email`, the out folder becomes a git repository with one commit by
// Jonathan Freites with that email; without it, only the files are written.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, posix, resolve } from "node:path";

const ROOT = join(import.meta.dirname, "..");

/** What may be public: a tracked path is public when one of these matches it. */
export const PUBLIC: readonly RegExp[] = [
  /^\.changeset\/.+/,
  /^\.github\/(dependabot|FUNDING)\.yml$/,
  /^\.github\/ISSUE_TEMPLATE\/[a-z]+\.yml$/,
  /^\.github\/workflows\/(ci|deploy|docs|from-npm|node-versions|weekly)\.yml$/,
  /^\.(gitignore|nvmrc|pnpmfile\.mjs)$/,
  /^(apps|packages|plugins|themes|starters|fixtures|deploy|brand|sites)\/.+/,
  /^scripts\/[^/]+\.ts$/,
  /^docs\/adr\/[^/]+\.md$/,
  /^docs\/architecture\.md$/,
  /^(biome\.jsonc|docker-compose\.s3\.yml|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json)$/,
  /^(AGENTS|README|CONTRIBUTING|SECURITY|TRADEMARK)\.md$/,
  /^(LICENSE|NOTICE)$/,
];

/** Never public, even under a folder `PUBLIC` allows. */
export const PRIVATE: readonly RegExp[] = [/(^|\/)\.env$/, /(^|\/)\.public-terms$/];

export function isPublic(path: string): boolean {
  return PUBLIC.some((re) => re.test(path)) && !PRIVATE.some((re) => re.test(path));
}

export interface Finding {
  readonly file: string;
  readonly line: number;
  readonly kind: "term" | "email" | "path" | "ip" | "metadata" | "link" | "secret";
  readonly text: string;
}

/** Domains reserved for examples and tests (RFC 2606, RFC 6761), and ours. */
const EXAMPLE_DOMAIN =
  /(^|\.)(example(\.(com|org|net))?|ejemplo\.com|test|invalid|localhost|b\.co|x\.org|youtu\.be)$/i;

/** Public addresses that tests and docs name on purpose. */
const KNOWN_IPS = new Set([
  "1.1.1.1",
  "1.2.3.0",
  "1.2.3.4",
  "8.8.8.8",
  "9.9.9.9",
  "93.184.215.14",
  "100.100.100.200",
  // Just outside a private range, in the tests of the private ranges.
  "100.128.0.1",
  "172.32.0.1",
]);

/** The tests' fixed secrets: gitleaks reports them, and they are not secrets. */
const TEST_SECRETS = [
  "an-end-to-end-secret-with-at-least-32-chars",
  "a-test-secret-that-is-long-enough-1234",
  "s3cret-api-key",
];

/**
 * Public texts that hold a forbidden term on purpose, allowed only exactly as
 * written: the project's funding page. The term itself stays forbidden
 * everywhere else, on the same line too.
 */
export const KNOWN_TERM_TEXTS = ["https://buymeacoffee.com/jfreites", "buy_me_a_coffee: jfreites"];

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** A line without the texts of `KNOWN_TERM_TEXTS`, each only where it ends a word. */
function withoutKnownTermTexts(line: string): string {
  return KNOWN_TERM_TEXTS.reduce(
    (rest, known) => rest.replace(new RegExp(`${escapeRegExp(known)}(?![\\w-])`, "g"), " "),
    line,
  );
}

/** Paths of sample files that are fake on purpose. */
const KNOWN_PATHS = [/^file:\/\/\/C:\/Users\/Ana\//];

function reservedIp(ip: string): boolean {
  const [a = 0, b = 0, c = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** A text as forbidden terms are compared: no case, spaces, hyphens or underscores. */
export const squash = (text: string): string => text.toLowerCase().replace(/[\s_-]+/g, "");

/** What a text file holds that must not be public. */
export function textFindings(file: string, text: string, terms: readonly string[]): Finding[] {
  const found: Finding[] = [];
  const lines = text.split("\n");
  lines.forEach((content, index) => {
    const line = index + 1;
    const squashed = squash(withoutKnownTermTexts(content));
    for (const term of terms)
      if (squashed.includes(squash(term))) found.push({ file, line, kind: "term", text: term });
    for (const [email, domain = ""] of content.matchAll(
      /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g,
    ))
      if (!EXAMPLE_DOMAIN.test(domain)) found.push({ file, line, kind: "email", text: email });
    for (const [path] of content.matchAll(
      /(?:file:\/\/\/)?(?:\/Users\/[^/\s"'`]+|\/Volumes\/[^/\s"'`]+|\/home\/[a-z][^/\s"'`]*|[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`]+)[\\/]?/g,
    ))
      if (!KNOWN_PATHS.some((re) => re.test(path)))
        found.push({ file, line, kind: "path", text: path });
    for (const [, ip = ""] of content.matchAll(/(?<![\d.\w])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.\w])/g))
      if (
        ip.split(".").every((part) => Number(part) < 256) &&
        !reservedIp(ip) &&
        !KNOWN_IPS.has(ip)
      )
        found.push({ file, line, kind: "ip", text: ip });
  });
  return found;
}

/** Relative Markdown links to a path that is not in the public tree. */
export function linkFindings(file: string, text: string, tree: ReadonlySet<string>): Finding[] {
  const found: Finding[] = [];
  text.split("\n").forEach((content, index) => {
    for (const [, target = ""] of content.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^([a-z]+:|#|\/)/i.test(target)) continue;
      const path = posix.normalize(posix.join(posix.dirname(file), target.split("#")[0] ?? ""));
      const isFolder = [...tree].some((p) => p.startsWith(`${path.replace(/\/$/, "")}/`));
      if (!tree.has(path) && !isFolder)
        found.push({ file, line: index + 1, kind: "link", text: target });
    }
  });
  return found;
}

/** The metadata an image carries, by ImageMagick (`magick identify`). */
function imageMetadata(path: string): string[] {
  const out = spawnSync("magick", ["identify", "-verbose", path], { encoding: "utf8" });
  if (out.status !== 0) return ["could not be read by ImageMagick"];
  return out.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(exif|xmp|iptc|comment|gps|8bim|icc:copyright|Artist|Author)/i.test(line))
    .filter((line) => !/^exif:(ExifOffset|PixelXDimension|PixelYDimension|ColorSpace)/i.test(line));
}

const BINARY = /\.(png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|zip|gz|tgz|wasm|db)$/i;
const IMAGE = /\.(png|jpe?g|webp|gif|avif)$/i;

function readTerms(): string[] {
  const file = join(ROOT, ".public-terms");
  if (!existsSync(file))
    throw new Error(".public-terms is missing: one forbidden term per line, never tracked");
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

function gitleaks(folder: string): Finding[] {
  const report = join(dirname(folder), "gitleaks.json");
  const config = join(dirname(folder), "gitleaks.toml");
  const allowed = TEST_SECRETS.map((secret) => JSON.stringify(secret)).join(", ");
  writeFileSync(config, `[extend]\nuseDefault = true\n\n[allowlist]\nregexes = [${allowed}]\n`);
  const run = spawnSync(
    "gitleaks",
    [
      "dir",
      folder,
      "--no-banner",
      "--redact",
      "--config",
      config,
      "--report-format",
      "json",
      "--report-path",
      report,
    ],
    { encoding: "utf8" },
  );
  if (run.error) throw new Error("gitleaks is not installed");
  if (run.status === 0) return [];
  const leaks = JSON.parse(readFileSync(report, "utf8")) as {
    File: string;
    StartLine: number;
    RuleID: string;
  }[];
  return leaks.map((leak) => ({
    file: leak.File.slice(folder.length + 1),
    line: leak.StartLine,
    kind: "secret",
    text: leak.RuleID,
  }));
}

function main(): void {
  const args = process.argv.slice(2);
  const out = args[0];
  if (out === undefined || out.startsWith("--"))
    throw new Error("usage: node scripts/prepare-public.ts <out folder> [--email <email>]");
  const emailAt = args.indexOf("--email");
  const email = emailAt === -1 ? undefined : args[emailAt + 1];
  const folder = resolve(out);
  if (normalize(folder).startsWith(normalize(ROOT)))
    throw new Error("the out folder must be outside the repository");

  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(ROOT, path)));
  const files = tracked.filter(isPublic);
  const tree = new Set(files);
  const terms = readTerms();

  const findings: Finding[] = [];
  for (const file of files) {
    const path = join(ROOT, file);
    if (IMAGE.test(file))
      for (const text of imageMetadata(path))
        findings.push({ file, line: 0, kind: "metadata", text });
    if (BINARY.test(file)) continue;
    const text = readFileSync(path, "utf8");
    findings.push(...textFindings(file, text, terms));
    if (file.endsWith(".md") || file.endsWith(".mdx"))
      findings.push(...linkFindings(file, text, tree));
  }

  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const file of files) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    cpSync(join(ROOT, file), join(folder, file));
  }
  findings.push(...gitleaks(folder));

  const left = tracked.filter((path) => !tree.has(path));
  console.log(`Public: ${files.length} files. Left out: ${left.length}.`);
  for (const path of left) console.log(`  left out: ${path}`);
  if (findings.length > 0) {
    rmSync(folder, { recursive: true, force: true });
    console.log(`\n${findings.length} findings; nothing was written:`);
    for (const f of findings) console.log(`  ${f.kind}: ${f.file}:${f.line}: ${f.text}`);
    process.exitCode = 1;
    return;
  }
  if (email === undefined) {
    console.log(`\nNo findings. The files are in ${folder}; no commit (no --email).`);
    return;
  }
  const git = (...rest: string[]) =>
    execFileSync("git", rest, {
      cwd: folder,
      stdio: "inherit",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Jonathan Freites",
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: "Jonathan Freites",
        GIT_COMMITTER_EMAIL: email,
      },
    });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "CoreLeaf, the first public alpha");
  console.log(`\nNo findings. ${folder} holds one commit.`);
}

if (process.argv[1] === import.meta.filename) main();
