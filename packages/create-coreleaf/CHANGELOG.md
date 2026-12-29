# create-coreleaf

## 0.6.0

### Minor Changes

- 23373f4: `create-coreleaf`, the skeleton (the alpha's task 4): checks Node before anything, asks the folder and the starter (`--yes` asks nothing), never writes into a folder with content, writes a site's folder with its two secrets in a private `.env`, and installs with the package manager that ran it.
- 3fb47c1: Node 24 from 24.3.0 (ADR 0062, amended): the whole suite passes from that release; 24.0.0 to 24.2.0 failed it. Node 26 from 26.0.0, as before.

### Patch Changes

- 0731163: Node 24 from 24.0.0 and Node 26 from 26.0.0 (ADR 0062). `cms dev` restarts the server only when `cms.config.ts` or `.env` changed in content.
- 8501575: A new site gets the lockfile made for its version before it was published, for pnpm or npm, and a pnpm site a `pnpm-workspace.yaml` that excludes CoreLeaf from pnpm's release age.
