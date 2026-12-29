// The Node versions the server runs on (ADR 0061): its package's `engines`,
// checked at start. A release archive does not carry Node, so a server on
// another version stops with a message that says which one it needs.
import { readFileSync } from "node:fs";
import semver from "semver";
import { z } from "zod";

const ManifestSchema = z.object({ engines: z.object({ node: z.string().min(1) }) });

/** The range in the server's `package.json`, the archive's own at its root. */
export function supportedNodeRange(
  manifest: URL = new URL("../package.json", import.meta.url),
): string {
  return ManifestSchema.parse(JSON.parse(readFileSync(manifest, "utf8"))).engines.node;
}

/** Why this Node cannot run the server, or null when it can. */
export function nodeVersionProblem(version: string, range: string): string | null {
  if (semver.satisfies(version, range)) return null;
  return `This CMS needs Node ${range}, and this is Node ${version}. Install a Node version in that range and start it again.`;
}
