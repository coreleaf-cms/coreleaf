import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  adminColorProblems,
  CONTRAST_PAIRS,
  contrast,
  contrastProblems,
  fileColorProblems,
  pluginColorWarnings,
  TOKENS_FILE,
  themedColors,
} from "./check-admin-colors.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "cms-admin-colors-"));
  dirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const problemsOf = (file: string, source: string) => fileColorProblems(file, source).length;

describe("check-admin-colors", () => {
  it.each([
    ['<div style={{ color: "#1d4ed8" }} />', "a.tsx"],
    ['const shade = "#FFF";', "a.ts"],
    ['const shade = "#ffffff80";', "a.ts"],
    ["color: rgb(0 0 0);", "a.css"],
    ['background: "rgba(0, 0, 0, 0.5)"', "a.tsx"],
    ["border-color: hsl(210 40% 50%);", "a.css"],
    ["outline-color: oklch(0.5 0.1 150);", "a.css"],
    ["color: oklch(from var(--x) l c h);", "a.css"],
    ["color: white;", "a.css"],
    ['<p className="text-red-500" />', "a.tsx"],
    ['<p className="hover:bg-slate-100/50" />', "a.tsx"],
    ['<p className="border-t-gray-200" />', "a.tsx"],
    ['<p className="bg-white text-black" />', "a.tsx"],
    ['<p className="text-[#ff0000]" />', "a.tsx"],
    ['<p className="bg-[oklch(0.5_0.1_150)]" />', "a.tsx"],
    ['<p className="dark:fill-[color:var(--x)]" />', "a.tsx"],
  ])("refuses %s", (line, file) => {
    expect(problemsOf(file, line)).toBe(1);
  });

  it.each([
    ['<p className="bg-primary text-primary-foreground" />', "a.tsx"],
    ['<p className="border-border ring-ring text-muted-foreground" />', "a.tsx"],
    ['<p className="bg-transparent text-current shadow-md text-sm" />', "a.tsx"],
    ["color: var(--cms-color-foreground);", "a.css"],
    ["background: color-mix(in oklch, var(--cms-color-primary) 20%, transparent);", "a.css"],
    ['"appearance.colorHelp": "Hex (#rrggbb) or oklch(L C H).",', "a.ts"],
    ['<a href="#main">Skip</a>', "a.tsx"],
    ["&#123; &#x1F600;", "a.html"],
    ["const issue = 'see #12a-note';", "a.ts"],
    ['// cms-allow-color: the color input\'s value\nreturn "#000000";', "a.ts"],
    ['return "#000000"; // cms-allow-color: the color input needs a hex', "a.ts"],
  ])("allows %s", (line, file) => {
    expect(problemsOf(file, line)).toBe(0);
  });

  it("needs a reason after the allow marker", () => {
    expect(problemsOf("a.ts", 'return "#000000"; // cms-allow-color:')).toBe(1);
  });

  it("checks the admin's source, not the tokens file, tests nor other packages", () => {
    const root = repo({
      [TOKENS_FILE]: ":root { --cms-color-primary: oklch(0.5 0.13 150); }\n",
      "packages/admin-ui/src/button.tsx": 'export const b = "bg-blue-600";\n',
      "apps/admin/src/routes/home.tsx": 'const a = "ok";\nconst c = "#123456";\n',
      "apps/admin/src/routes/home.test.tsx": 'const c = "#123456";\n',
      "apps/admin/src/__fixtures__/paste.ts": 'const c = "rgb(1 2 3)";\n',
      "apps/admin/index.html": '<meta name="theme-color" content="#ffffff" />\n',
      "packages/editor/src/x.css": "color: red;\n",
    });
    expect(adminColorProblems(root)).toEqual([
      expect.stringMatching(/^apps\/admin\/index\.html:1: a hex color/),
      expect.stringMatching(/^apps\/admin\/src\/routes\/home\.tsx:2: a hex color/),
      expect.stringMatching(/^packages\/admin-ui\/src\/button\.tsx:1: a Tailwind palette color/),
    ]);
  });

  it("passes this repository", () => {
    expect(adminColorProblems(join(import.meta.dirname, ".."))).toEqual([]);
  });
});

describe("the tokens' contrast", () => {
  const tokens = readFileSync(join(import.meta.dirname, "..", TOKENS_FILE), "utf8");

  it("measures as WCAG 2.2 does", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBe(1);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });

  it("reads each light-dark() pair of hex colors", () => {
    const colors = themedColors(
      ":root { --cms-color-text: light-dark(#151A21, #e8ecf1); --cms-color-alias: var(--cms-color-text); }",
    );
    expect([...colors]).toEqual([["text", { light: "#151a21", dark: "#e8ecf1" }]]);
  });

  it("fails a pair under its least contrast, in the theme where it falls", () => {
    const pairs = CONTRAST_PAIRS.flatMap(([fg, bgs]) => [fg, ...bgs]);
    const fine = [...new Set(pairs)]
      .map((name) => `--cms-color-${name}: light-dark(#808080, #808080);`)
      .join("\n");
    // Every token the same gray: every pair is 1:1, in both themes.
    const problems = contrastProblems(fine);
    expect(problems.length).toBe(
      CONTRAST_PAIRS.reduce((sum, [, backgrounds]) => sum + backgrounds.length * 2, 0),
    );
    expect(problems[0]).toMatch(
      /--cms-color-text on --cms-color-background in the light theme is 1\.00:1, under 4\.5:1/,
    );
  });

  it("names a token of a pair that is missing", () => {
    expect(contrastProblems("")).toContain(
      `${TOKENS_FILE}: --cms-color-text is not a light-dark() pair of hex colors`,
    );
  });

  it("passes the admin's tokens, in both themes", () => {
    expect(contrastProblems(tokens)).toEqual([]);
  });

  it("keeps today's tokens, which plugins already built use, as aliases", () => {
    for (const name of [
      "background",
      "foreground",
      "surface",
      "muted",
      "muted-foreground",
      "border",
      "ring",
      "primary",
      "primary-foreground",
      "danger",
      "danger-foreground",
      "overlay",
    ]) {
      expect(tokens, name).toMatch(new RegExp(`--cms-color-${name}:`));
    }
  });
});

describe("the bundled plugins' admin colors", () => {
  it("warns of a literal color in a bundled plugin's admin code", () => {
    const root = repo({
      "plugins/forms/src/admin/ui.tsx":
        'const a = "var(--cms-color-border)";\nconst b = "#ff0000";\n',
      "plugins/forms/src/admin/ui.test.tsx": 'const b = "#ff0000";\n',
      "plugins/forms/src/index.ts": 'const b = "#ff0000";\n',
    });
    expect(pluginColorWarnings(root)).toEqual([
      expect.stringMatching(/^plugins\/forms\/src\/admin\/ui\.tsx:2: a hex color/),
    ]);
  });

  it("finds none in this repository's", () => {
    expect(pluginColorWarnings(join(import.meta.dirname, ".."))).toEqual([]);
  });
});
