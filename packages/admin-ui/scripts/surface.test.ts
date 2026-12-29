import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { declarations, emitSurface, SNAPSHOT, surfaceProblems } from "./surface.ts";

const DTS = [
  'import type { ComponentProps } from "react";',
  "/** The button's props. */",
  'export type ButtonProps = ComponentProps<"button"> & {',
  "    /** Renders the child. */",
  "    asChild?: boolean;",
  "};",
  "export declare function Button(props: ButtonProps): JSX.Element;",
  "export {};",
  "//# sourceMappingURL=button.d.ts.map",
].join("\n");

describe("admin-ui's public surface", () => {
  it("reads a declaration file's statements by name, without comments nor imports", () => {
    const found = declarations(DTS);
    expect([...found.keys()]).toEqual(["ButtonProps", "Button"]);
    expect(found.get("ButtonProps")).toBe(
      'export type ButtonProps = ComponentProps<"button"> & {\n    asChild?: boolean;\n};',
    );
  });

  it("fails on a removal or a change, and allows an addition", () => {
    const before = { "a#A": "export type A = string;", "a#B": "export type B = number;" };
    expect(surfaceProblems(before, { ...before, "a#C": "export type C = boolean;" })).toEqual([]);
    expect(surfaceProblems(before, { "a#A": before["a#A"] })).toEqual(["a#B was removed"]);
    expect(
      surfaceProblems(before, { ...before, "a#A": "export type A = string | null;" })[0],
    ).toMatch(/^a#A changed/);
  });

  it("lets a catalog's texts change and grow, never lose a key", () => {
    const was = 'export declare const uiMessages: Messages<{\n    readonly close: "Close";\n}>;';
    const key = "messages#uiMessages";
    expect(
      surfaceProblems(
        { [key]: was },
        {
          [key]: was
            .replace('"Close"', '"Close it"')
            .replace("}>", '    readonly open: "Open";\n}>'),
        },
      ),
    ).toEqual([]);
    expect(
      surfaceProblems({ [key]: was }, { [key]: "export declare const uiMessages: Messages<{}>;" }),
    ).toEqual(["messages#uiMessages lost the keys close"]);
  });

  // It runs `tsc` over the package: about 2 s here, past Vitest's 5 s default on CI's runners.
  it("is what the snapshot says: nothing removed nor changed", { timeout: 60_000 }, () => {
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Record<string, string>;
    expect(surfaceProblems(snapshot, emitSurface())).toEqual([]);
  });
});
