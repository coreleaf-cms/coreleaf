import { describe, expect, it } from "vitest";
import { manifestVersions, withVersion } from "./manifest-versions.ts";

describe("manifest-versions", () => {
  it("every bundled plugin's manifest has its package's version", () => {
    const versions = manifestVersions();
    expect(versions.length).toBeGreaterThan(0);
    for (const m of versions) expect(m.manifestVersion, m.manifest).toBe(m.packageVersion);
  });

  it("changes only the version, keeping the file's layout", () => {
    const text = '{\n  "name": "x",\n  "version": "0.1.1",\n  "engines": { "cms": ">=0.3.0" }\n}\n';
    expect(withVersion(text, "0.6.0")).toBe(
      '{\n  "name": "x",\n  "version": "0.6.0",\n  "engines": { "cms": ">=0.3.0" }\n}\n',
    );
  });
});
