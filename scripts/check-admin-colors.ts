// Checks that the admin's colors all come from the --cms-* tokens (ADR 0019), so a
// change of tokens re-colors the whole admin. Outside the tokens file of
// @coreleaf/admin-ui, the source of apps/admin and packages/admin-ui may not use:
// - literal colors: hex (`#1d4ed8`), `rgb()`, `rgba()`, `hsl()`, `hsla()`, `oklch()`,
//   `oklab()`, `lch()`, `lab()`, `hwb()`, and named colors in CSS declarations;
// - Tailwind color classes outside the tokens: the palette (`bg-red-500`), `black`
//   and `white`, and arbitrary values (`text-[#fff]`, `bg-[oklch(…)]`).
// A color that is data rather than styling (the value of a color input) is allowed
// on a line that has, or follows a line that has, `cms-allow-color: <reason>`.
// Tests and fixtures are not checked. Run by `pnpm lint`; tested by
// `scripts/check-admin-colors.test.ts`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Where the admin's source lives. */
const SOURCES = ["apps/admin/src", "packages/admin-ui/src"];
/** Files outside those folders that are checked too. */
const EXTRA_FILES = ["apps/admin/index.html"];
/** The only file that may define colors: the tokens of @coreleaf/admin-ui. */
export const TOKENS_FILE = "packages/admin-ui/src/styles.css";

const CHECKED = /\.(ts|tsx|css|html)$/;
const SKIPPED = /(\.test\.tsx?$|(^|\/)__fixtures__\/)/;

const HEX = /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i;
const FUNCTION = /(?<![\w-])(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb)\(\s*(?:[-+.\d]|from\b|none\b)/i;
const NAMED_IN_CSS =
  /(?:^|[\s;{])(?:color|background(?:-color)?|border(?:-[a-z]+)*-color|border|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|text-decoration-color)\s*:[^;]*(?<![\w-])(?:black|white|red|green|blue|gray|grey|yellow|orange|purple|pink|brown|navy|silver|maroon|teal|olive|lime|aqua|fuchsia)(?![\w-])/i;

const PALETTE =
  "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|taupe|mauve|mist|olive";
const UTILITY =
  "bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|inset-ring|outline|divide|placeholder|accent|caret|fill|stroke|decoration|shadow|inset-shadow|drop-shadow|from|via|to";
const TAILWIND_PALETTE = new RegExp(
  `(?<![\\w-])(?:[a-z-]+:)*(?:${UTILITY})-(?:(?:${PALETTE})-\\d{2,3}|black|white)(?![\\w-])`,
);
const TAILWIND_ARBITRARY = new RegExp(
  `(?<![\\w-])(?:[a-z-]+:)*(?:${UTILITY})-\\[(?:color:|#|(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb)\\()`,
  "i",
);

const ALLOW = /cms-allow-color:\s*\S/;

/** What is wrong with one line, or `null`. */
export function colorProblem(line: string, file: string): string | null {
  if (HEX.test(line)) return "a hex color";
  if (FUNCTION.test(line)) return "a color function";
  if (file.endsWith(".css") && NAMED_IN_CSS.test(line)) return "a named color";
  if (TAILWIND_PALETTE.test(line)) return "a Tailwind palette color";
  if (TAILWIND_ARBITRARY.test(line)) return "an arbitrary Tailwind color";
  return null;
}

/** The problems of one file's source, as `file:line: …`. */
export function fileColorProblems(file: string, source: string): string[] {
  const lines = source.split("\n");
  return lines.flatMap((line, i) => {
    const problem = colorProblem(line, file);
    if (problem === null) return [];
    if (ALLOW.test(line) || ALLOW.test(lines[i - 1] ?? "")) return [];
    return [
      `${file}:${i + 1}: ${problem}; the admin's colors come from the --cms-* tokens of ${TOKENS_FILE}`,
    ];
  });
}

function filesOf(root: string): string[] {
  const inSources = SOURCES.filter((dir) => existsSync(join(root, dir))).flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map(
      (file) => `${dir}/${file}`,
    ),
  );
  return [...inSources, ...EXTRA_FILES.filter((file) => existsSync(join(root, file)))]
    .filter((file) => CHECKED.test(file) && !SKIPPED.test(file) && file !== TOKENS_FILE)
    .sort();
}

/** Every literal color of the admin's source at `root`. */
export function adminColorProblems(root: string): string[] {
  return filesOf(root).flatMap((file) =>
    fileColorProblems(file, readFileSync(join(root, file), "utf8")),
  );
}

/**
 * The pairs the tokens must keep readable, in both themes (the redesign's R-1):
 * a foreground token, the backgrounds it is shown on, and the least contrast
 * (WCAG 2.2: 4.5 for text, 3 for focus rings and the borders of controls).
 */
export const CONTRAST_PAIRS: readonly (readonly [string, readonly string[], number])[] = [
  ["text", ["background", "surface", "surface-raised", "muted"], 4.5],
  ["text-secondary", ["background", "surface", "surface-raised", "muted"], 4.5],
  ["accent-foreground", ["accent", "accent-hover"], 4.5],
  ["link", ["background", "surface", "surface-raised"], 4.5],
  ["focus-ring", ["background", "surface", "surface-raised"], 3],
  ["border-strong", ["background", "surface", "surface-raised"], 3],
  ["danger-foreground", ["danger"], 4.5],
  // Errors are written in danger.
  ["danger", ["background", "surface", "surface-raised"], 4.5],
  ["success-text", ["success-subtle", "surface", "background"], 4.5],
  ["warning-text", ["warning-subtle", "surface", "background"], 4.5],
  ["danger-text", ["danger-subtle", "surface", "background"], 4.5],
  ["info-text", ["info-subtle", "surface", "background"], 4.5],
];

type Themed = { light: string; dark: string };

/** The `--cms-color-*: light-dark(#light, #dark)` tokens of a stylesheet, by name. */
export function themedColors(css: string): Map<string, Themed> {
  const colors = new Map<string, Themed>();
  for (const [, name, light, dark] of css.matchAll(
    /--cms-color-([\w-]+):\s*light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)/gi,
  )) {
    if (name !== undefined && light !== undefined && dark !== undefined) {
      colors.set(name, { light: light.toLowerCase(), dark: dark.toLowerCase() });
    }
  }
  return colors;
}

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** The relative luminance of a `#rrggbb` color (WCAG 2.2). */
const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

/** The contrast ratio of two `#rrggbb` colors (WCAG 2.2), from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Every pair of `CONTRAST_PAIRS` below its least contrast, in either theme. */
export function contrastProblems(css: string): string[] {
  const colors = themedColors(css);
  return CONTRAST_PAIRS.flatMap(([foreground, backgrounds, least]) =>
    backgrounds.flatMap((background) =>
      (["light", "dark"] as const).flatMap((theme) => {
        const fg = colors.get(foreground)?.[theme];
        const bg = colors.get(background)?.[theme];
        if (fg === undefined || bg === undefined) {
          return [
            `${TOKENS_FILE}: --cms-color-${fg === undefined ? foreground : background} is not a light-dark() pair of hex colors`,
          ];
        }
        const ratio = contrast(fg, bg);
        return ratio >= least
          ? []
          : [
              `${TOKENS_FILE}: --cms-color-${foreground} on --cms-color-${background} in the ${theme} theme is ${ratio.toFixed(2)}:1, under ${least}:1`,
            ];
      }),
    ),
  );
}

/**
 * Literal colors in the admin code of the bundled plugins (`plugins/<name>/src/admin`):
 * warnings, not errors (the owner, 2026-12-21). Such a color does not follow the
 * admin's theme.
 */
export function pluginColorWarnings(root: string): string[] {
  const plugins = join(root, "plugins");
  if (!existsSync(plugins)) return [];
  return readdirSync(plugins)
    .map((name) => `plugins/${name}/src/admin`)
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .map((file) => `${dir}/${file}`)
        .filter((file) => CHECKED.test(file) && !SKIPPED.test(file)),
    )
    .sort()
    .flatMap((file) => fileColorProblems(file, readFileSync(join(root, file), "utf8")));
}

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  for (const warning of pluginColorWarnings(root)) console.warn(`Warning: ${warning}`);
  const problems = [
    ...adminColorProblems(root),
    ...contrastProblems(readFileSync(join(root, TOKENS_FILE), "utf8")),
  ];
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  console.log("Admin colors: OK");
}
