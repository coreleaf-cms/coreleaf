import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_CHOICES, THEME_KEY } from "./theme.ts";

const source = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

describe("the admin's theme", () => {
  it("is read before the first paint from the key the toggle keeps it under", () => {
    expect(source("theme-boot.js")).toContain(`localStorage.getItem("${THEME_KEY}")`);
  });

  it("applies only the explicit choices; system leaves the tokens to the system", () => {
    const boot = source("theme-boot.js");
    for (const choice of THEME_CHOICES.filter((choice) => choice !== "system")) {
      expect(boot).toContain(`theme === "${choice}"`);
    }
    expect(boot).not.toContain('"system"');
  });

  it("turns Zod's JIT off before the SDK builds its schemas", () => {
    const main = source("main.tsx");
    const imports = [...main.matchAll(/^import\s.*?["']([^"']+)["'];?$/gms)].map((m) => m[1]);
    expect(imports[0]).toBe("./zod-jitless.ts");
  });
});
