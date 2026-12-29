// The development site's code definitions (ADR 0010, ADR 0016). This folder
// is a site's folder as a deployment has it (ADR 0061): no package.json and no
// node_modules; the server loads its own copy of what this file imports.
import { defineConfig } from "coreleaf";

export default defineConfig({});
