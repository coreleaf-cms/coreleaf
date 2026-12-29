import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const router = readFileSync(join(import.meta.dirname, "router.tsx"), "utf8");

describe("the admin's routes", () => {
  it("load lazily, except the shell and the dashboard", () => {
    const eager = [...router.matchAll(/^import [^;]*? from "\.\/routes\/([^"]+)";$/gms)].map(
      (match) => match[1],
    );
    expect(eager.sort()).toEqual(["errors.tsx", "layout.tsx", "pages.tsx"]);
    const lazy = [...router.matchAll(/import\("\.\/routes\/([^"]+)"\)/g)].map((match) => match[1]);
    expect(lazy.length).toBeGreaterThan(0);
    expect(lazy.every((file) => file?.endsWith(".lazy.tsx"))).toBe(true);
  });
});
