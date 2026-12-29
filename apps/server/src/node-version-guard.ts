// Imported first by the server's and the CLI's entry points (ADR 0061): on a
// Node outside the supported range, they stop before anything else runs.
import { nodeVersionProblem, supportedNodeRange } from "./node-version.ts";

const problem = nodeVersionProblem(process.versions.node, supportedNodeRange());
if (problem !== null) {
  console.error(problem);
  process.exit(1);
}
