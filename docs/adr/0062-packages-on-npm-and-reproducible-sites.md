# 0062. Packages on npm and reproducible sites

- Status: Accepted
- Date: 2026-12-27
- Amends: [0061](0061-distribution-the-sites-folder-and-a-release-archive.md)

## Context

A developer creates a site with `pnpm create coreleaf` or `npm create coreleaf`, outside our repository. The site installs CoreLeaf from npm, so it never reads our lockfile: without care, each new site resolves its indirect dependencies on the day it is created, and two sites made a week apart run different code. The site's folder is the contract of ADR 0061; this decision is how that folder gets the CMS.

Some of CoreLeaf's packages are meant to be used by a site, a theme or a plugin; the rest are how the server is built, and change with it.

## Decision

### Public and internal packages

- **Public API**, with stability rules for `0.x` written in the docs: the minor version is kept for incompatible changes; everything compatible, new features included, goes in a patch. With one version for all, each minor leaves out the plugins and themes whose `engines.cms` reads `^0.5.0`, so a minor is rare and announced:
  - `coreleaf`: the server, the `cms` CLI, and `defineConfig` re-exported (a site writes `import { defineConfig } from "coreleaf"`). The module hook of ADR 0061 still gives a `cms.config.ts` without `node_modules` the server's copy.
  - `create-coreleaf`: the site's generator.
  - `@coreleaf/plugin-kit`, `@coreleaf/admin-ui`, `@coreleaf/sdk`.
- **Internal**, published only because `coreleaf` depends on them: `@coreleaf/schema`, `core`, `db`, `render`, `editor`, `admin`, the bundled plugins and the base theme. Each says `"description": "Internal package of CoreLeaf: no stable API"`. A site never imports one: the public packages' types re-export what they expose, and a test compiles a site that imports only public packages.
- **One version for all** (a Changesets `fixed` group), which is the CMS's version, the one `engines.cms` is checked against. A bundled plugin's `plugin.json` carries it too: `pnpm version-packages` runs `changeset version`, which bumps only `package.json`, then `scripts/manifest-versions.ts`, which copies the version over (a test checks they match).
- **Plain `0.x` versions under `latest`** (`0.5.0`, no suffix). npm puts `latest` on a package's first publish whatever tag it is given, and never moves it after, so a separate tag would leave `pnpm create coreleaf` on the first version forever. That it is an alpha is said by the README and by `create-coreleaf`.
- **`$schema`** in `theme.json`, `plugin.json` and a content pack's `content.json` points to the copy inside the installed `coreleaf` package (`./node_modules/coreleaf/schemas/…`): it works offline and matches the version the site runs. The published URL stays for those who have no site.

### Reproducible sites, in two layers

1. **Exact versions in `dependencies`** of every published package, never a range. `peerDependencies` stay ranges.
2. **The site's lockfile.** `create-coreleaf` writes `pnpm-lock.yaml` or `package-lock.json`, for the package manager it runs with. Both are made in CI **before publishing**, against a local registry holding the very tarballs that are then published: they carry no URL of that registry, and they list sharp's binaries for every platform. A new site installs exactly the tree CI tested. `create-coreleaf` is published last in a release, since it carries the lockfiles.

No `npm-shrinkwrap.json`: the site's lockfile already covers npm, and a shrinkwrapped tree could install a second copy of `zod` or `preact`, which must be one. A project that adds `coreleaf` by hand gets no tested lockfile: an accepted risk in the alpha, written in the docs, watched by a weekly CI job that installs without lockfiles. An indirect dependency that breaks becomes a direct one, with an exact version, in the next release. Whether the server bundles its dependencies is decided before 1.0.

### What a site's install must not do

- **Refuse a CoreLeaf just published.** pnpm already holds back versions younger than a day, and checks the lockfile too; a site that set the age itself would turn strict and refuse a release published a minute before. The site's `pnpm-workspace.yaml` writes only `minimumReleaseAgeExclude` (`coreleaf`, `create-coreleaf`, `@coreleaf/*`), never `minimumReleaseAge`. The exclusions cover CoreLeaf alone, and pnpm checks every entry of the lockfile again: so the lockfiles are made with no third-party package younger than a day. A test installs a release published a minute before.
- **The first day of a release.** `pnpm create coreleaf` resolves `create-coreleaf` itself under the same rule, so for a day it may run the previous version. That is accepted because each version creates a complete site of its own version; the docs say how to ask for the new one: `pnpm create coreleaf@<version>`.
- **Ask to approve install scripts.** The server's production tree runs none today (sharp ships prebuilt binaries as optional packages). CI fails if a new site's install asks for an approval, so a new dependency with a script is a decision, not a surprise.

### Package managers

Tested in CI: pnpm 11 and 12, and the npm that ships with each supported Node (11 with Node 24). Yarn and Bun are not supported in the alpha: `create-coreleaf` run by either stops before writing anything, with a message that names pnpm and npm; it never leaves half a site.

### The site's secrets

`create-coreleaf` writes the site's `.env` with mode 600 and two secrets:

- `CMS_AUTH_SECRET` signs the session cookies and their cache. The server uses Better Auth with email and password only: its OAuth, two-factor and JWT features, the ones that encrypt data with the secret, are not enabled, so nothing stored is encrypted with it. A new one signs everyone out, nothing more. Enabling one of those features later revisits this.
- `CMS_ENCRYPTION_KEY` encrypts the secrets typed in the admin (ADR 0025). It is the site's key, in `.env` rather than in the data folder's `encryption.key`, so one file holds what must be kept; when both exist, the variable wins, as today. Backups never hold it (ADR 0060): `create-coreleaf` says to keep a copy elsewhere. Restoring a backup into a freshly created site finds a different key in `.env`: `cms restore` says to replace `CMS_ENCRYPTION_KEY` with the original one, or to use `--without-key`.

`.env.example` lists the variables with no values, for git: whoever clones the site gets no `.env`, and `cms dev` without one says which variables are missing and how to generate them.

`.gitignore` lists `.env` and `data/`, never `config/`: the exported config is meant for git (ADR 0010).

On Windows, the mode 600 protects nothing: the file is private through the user profile's permissions, and the docs say so.

### Node

Node 24 and Node 26, both LTS, each from the oldest release where the whole suite passes, found in task 1 by running it on earlier releases: today's minimum, 24.22.3, was only the version in use. The features the code needs (`node:sqlite` without a flag, type stripping, `module.registerHooks`, `zlib.crc32`) exist from 24.0. Both majors run in CI; the range is written `^24.x.y || ^26.x.y` and records the result and its reason. A new LTS joins the range once the suite passes on it.

Measured on 2026-12-27: the whole suite passes on 24.0.0, 26.0.0 and 26.15.1, so the range is `^24.0.0 || ^26.0.0`. **Amended 2026-12-29:** the scheduled run on 24.0.0 failed (four tests of `scripts/pack-plugin.test.ts`, which run `cms check` in a child process), and 24.2.0 too; the whole suite passes from 24.3.0, so the range is `^24.3.0 || ^26.0.0`. The cause on the earlier releases was not looked into: a site has no reason to run them. On 24.0.0 the server prints `node:sqlite`'s `ExperimentalWarning` at start, which later 24.x releases dropped; nothing else differs. A test on 26 showed that `fs.watch` may report a write made before the watch began: `cms dev` now restarts only when a file's content changed. The workflow "Node versions" runs the suite on 24.0.0, 26.0.0 and the latest 26, weekly and by hand, and before publishing.

### The site's image (amended 2026-12-30, 0.6.1)

A site is also deployed as a container (tested with Dokploy), so `create-coreleaf` writes a `Dockerfile` and a `.dockerignore` into every site, without asking: one `Dockerfile` per package manager, both in `packages/create-coreleaf/docker/`, which the package ships and the deployment guide shows for a site made before them.

- **`node:24-slim`:** Debian, so glibc, which sharp's prebuilt binaries need; Alpine's musl would need other ones. The CMS uses `node:sqlite`, so nothing is compiled. The image has corepack, but a pnpm site's image installs pnpm's major with npm (`pnpm@12`, the repository's): corepack would need the site to name its pnpm in `packageManager`, which it does not. A test keeps that major equal to the repository's.
- **Two stages:** the first installs the production dependencies from the lockfile only (`pnpm install --frozen-lockfile --prod`, `npm ci --omit=dev`); the second copies them and the site's folder. The site's theme, `cms.config.ts`, `config/` (the exported configuration, which is the site's repository's) and `content/` are in the image.
- **One volume at `/data`** (`CMS_DATA_DIR`): the database, the media, the encryption key file and the plugins and themes uploaded from the admin. The image runs as `node`, which owns `/data` and nothing else.
- **Secrets are the container's environment**, never the image's: `.dockerignore` keeps `.env` and `.env.*` out (`.env.example` in), with `data/`, `node_modules/` and `.git/`.
- **The exec form** (`CMD ["node", "node_modules/coreleaf/bin/cms.js", "start"]`): `cms start` runs the server in its own process, so SIGTERM reaches it, and it closes the server and the database before exiting with 0.
- **A health check with Node** against `/api/health`: the slim image has no curl.
- **One container per site, stopped before the next starts.** Two at once on the same volume would share the SQLite file, and the new one may be migrating it; so a deploy is "stop-first", with a few seconds without the site. This is the "one server process per site" of the alpha, said for containers.
- **CI** (`scripts/packages.ts --site --docker`) builds the blog site's image from the tarballs against the local registry, runs it with a volume, installs it with its sample content, then recreates the container: the content, a picture and the admin's sign-in must still be there, SIGTERM must stop it with 0, and the image must not hold `.env`.

## Consequences

- Five packages are a promise; the others may change in any release, which is what lets the server change.
- A site is as reproducible as its lockfile: one created with `create-coreleaf` installs what CI tested; one assembled by hand may not, and the docs say so.
- Every release builds the tarballs once, makes the lockfiles against them, tests a site with them, and only then publishes, `create-coreleaf` last. A local registry runs in CI for it, `scripts/registry.ts`, written for this, no dependency: it listens on 127.0.0.1, sets each CoreLeaf version's publish date (three days back to make the lockfiles, a minute back to test a site), and passes the rest to npm's registry with its tarball URLs pointed at itself. pnpm's lockfile so pins no URL, and a site behind a mirror installs through it; npm's records the local URLs, which become npm's registry's.
- The weekly job without lockfiles is how a break from an indirect dependency is seen before a developer sees it.
- With exact versions, a security fix in a dependency reaches a site only through a CoreLeaf release. So the repository has automatic alerts for its dependencies' advisories, and such a fix ships as a patch release without waiting for other work.
