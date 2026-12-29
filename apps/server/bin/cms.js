#!/usr/bin/env node
// `cms` for a site that installed CoreLeaf from npm (ADR 0062): the same
// command line as the release archive's `bin/cms`, on every system.
import { main } from "../dist/cli.js";

await main();
