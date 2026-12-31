# create-coreleaf

## 0.6.1

### Patch Changes

- 2530980: A new site's `AGENTS.md` links to the documentation published at https://coreleaf-cms.github.io/coreleaf/ instead of its source files on GitHub.
- 0231c68: `image_tag` takes `fetchpriority` (`high`, `low`, `auto`); `high` loads the image eagerly unless `loading` says otherwise, and `cms check` warns of `high` with `loading: "lazy"`. The starters' main images use `high`.
- 2baf026: `page.listing_url`: the page that lists an entry's collection (the front page or the posts page for the site's index, the archive for another collection, `nil` without one). The `blank` and `blog` starters link every post from an article with it.
- c16ef5d: A new site gets a `Dockerfile` and a `.dockerignore`: an image on `node:24-slim`, installed from the lockfile, running as `node`, with one volume at `/data` for the site's data, a health check, and a clean stop on SIGTERM. Secrets stay out of the image.

## 0.6.0

### Minor Changes

- 23373f4: `create-coreleaf`, the skeleton (the alpha's task 4): checks Node before anything, asks the folder and the starter (`--yes` asks nothing), never writes into a folder with content, writes a site's folder with its two secrets in a private `.env`, and installs with the package manager that ran it.
- 3fb47c1: Node 24 from 24.3.0 (ADR 0062, amended): the whole suite passes from that release; 24.0.0 to 24.2.0 failed it. Node 26 from 26.0.0, as before.

### Patch Changes

- 0731163: Node 24 from 24.0.0 and Node 26 from 26.0.0 (ADR 0062). `cms dev` restarts the server only when `cms.config.ts` or `.env` changed in content.
- 8501575: A new site gets the lockfile made for its version before it was published, for pnpm or npm, and a pnpm site a `pnpm-workspace.yaml` that excludes CoreLeaf from pnpm's release age.
