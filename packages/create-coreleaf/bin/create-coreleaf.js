#!/usr/bin/env node
// `pnpm create coreleaf` and `npm create coreleaf` run this. It checks Node
// first, on any version, and only then loads the rest, written for Node 24.
import { readFileSync } from "node:fs";
import { nodeProblem } from "./node-check.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const problem = nodeProblem(process.versions.node, pkg.engines.node);
if (problem !== null) {
  console.error(problem);
  process.exit(1);
}
import("../dist/main.js")
  .then((module) => module.main(process.argv.slice(2), process.env))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
