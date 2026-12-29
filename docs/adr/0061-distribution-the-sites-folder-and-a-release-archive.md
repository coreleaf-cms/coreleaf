# 0061. Distribution: the site's folder and a release archive

- Status: Accepted
- Date: 2026-12-23
- Amends: [0010](0010-config-as-versionable-files.md), [0044](0044-installing-updating-and-rolling-back-plugins-and-themes.md), [0057](0057-deployment-files-checked-in-ci.md)

## Context

Until now a site was installed by cloning the repository on the server, installing every workspace and building it there. The result held the tests, the fixtures, the documentation, the admin's sources and the development tools; the site's own files (`cms.config.ts`, its data by default) lived inside the server's package, so an update of the code and the site's files were mixed. Every path started from the current directory, and `cms.config.ts` imported `@coreleaf/plugin-kit` through the repository's `node_modules`: a site's files could not live anywhere else.

What a site owner needs is the opposite: the CMS as one compiled, read-only piece they replace on update, and a folder of their own that holds only what is theirs.

## Decision

### The site's folder

- **A site is a folder of its own**: `cms.config.ts`, `.env`, the exported config and, by default, the data (the database, the uploads, the encryption key file, the uploaded plugins and themes, the copies before migrating). Its own themes and plugins may live in it too.
- **`CMS_SITE_DIR` names it**, the same for the server and the CLI; the current directory by default. Every relative path starts from it: those of `CMS_DATA_DIR`, `CMS_CONFIG_FILE`, `CMS_CONFIG_DIR`, `CMS_UPLOADS_DIR` and a `sqlite:` URL, and those in `cms.config.ts` (its themes and plugins). The other variables keep their priority: `CMS_DATA_DIR=/var/lib/cms` puts the data elsewhere.
- **The server and the CLI read `<site>/.env` themselves**, under the variables the environment already has, as Node's `--env-file` does. One variable is all a process needs.
- **The CMS never writes in its own folder.** Everything it writes derives from the site's folder or from the data folder.
- **`cms.config.ts` needs no `node_modules`.** The module hook that loads the server's own copies of the shared names for uploaded packages (ADR 0044) covers the site's folder as well: `cms.config.ts` and the site's own files import `@coreleaf/plugin-kit`, `preact` and `zod` from the server, and any other name is refused, with the same closed list as an upload. A package the site installed in a `node_modules` of its folder, and lists by name, still gets the server's copy of a shared name and resolves its other dependencies as Node does.
- **The hook never covers the CMS's own folder**: a site's folder that holds the server's package, or sits inside it, is left to Node's resolution. A server run from its own folder, as its tests are, imports as before.
- **Development uses the same mechanism**: `pnpm dev` and the server's `cli` script use `sites/dev`, a site's folder in the repository with a `cms.config.ts` and an `.env.example`, and no `package.json`.

### The release archive

- **CI builds `coreleaf-<version>-linux-x64.tar.gz`**: the server, its CLI, the admin's build, the bundled plugins and the base theme, compiled, with their production dependencies. No tests, fixtures, documentation, admin sources or development tools.
- **One archive per platform**, because `sharp` ships a native binary. Linux x64 with glibc for now; arm64 when someone needs it.
- **Built with `pnpm deploy --prod`** from the server's package (`scripts/release.ts`), then checked against a list of what may be in it: a file outside the list fails the job. Its size is recorded in the run's summary. pnpm 12.21 needs no `injectWorkspacePackages` for it.
- **It carries** `VERSION` (the CMS's version, which is `@coreleaf/core`'s, the commit, the platform and the Node range), a `SHA256SUMS` published next to it, `THIRD_PARTY_LICENSES` (every third-party package's license file), `bin/cms` for the CLI, and the deployment files (`deploy/`). **It does not carry Node**: the server and the CLI read the range from their package's `engines` and, imported first, stop with a message naming it when Node is outside it.
- **pnpm's own files are removed** (its lockfile, workspace and state files, which name the build machine's folders), and the archive's `package.json` is rewritten to its name, version, `"type": "module"` and `engines`. The folders of pnpm's store keep their names, which encode the build machine's path to each workspace package.
- **What may be in it is a list:** the top folder's entries; inside a CoreLeaf package, what its `files` lists by kind (its build, a plugin's manifest and stylesheet, the base theme's files, the core's migrations); never a test, a fixture, a source, an `.env`, a database or a key file, anywhere. The list found the server's test helpers in its build, now left out.
- **The admin's dependencies are development dependencies:** the server serves its build and reads only its `package.json`. Two optional peers of the authentication library, a React renderer and the migrations' generator, are still installed by pnpm; they are never loaded.
- **While the repository is private**, the archive is a private artifact of the CI run. Nothing is published.

### Installing and updating

- **The CMS** in `/opt/cms/releases/<version>/`, with a link `/opt/cms/current` to the one in use. **The site's folder** outside it, in `/srv/cms`, with its data in `/var/lib/cms`, the folder systemd gives the service (`StateDirectory`).
- **Updating:** download, check the SHA-256, unpack, run `cms config check` with the new version against the site, move the link, restart. A start with migrations pending copies the database first (ADR 0056). The steps are in `deploy/steps.sh` (ADR 0057).
- **Rolling back:** point the link at the previous version and, when the update migrated the database, restore that copy too. What was written after the copy is lost, and the guide says so.

## Consequences

- An update replaces the CMS and never touches the site; the CMS's folder can be read-only.
- A path in `cms.config.ts` means the same wherever `CMS_CONFIG_FILE` points: it starts from the site's folder.
- `cms.config.ts` and a site's own plugins import only what the server shares, as an upload does; a site's plugin with other dependencies bundles them, or is installed as a package in the site's `node_modules`.
- A deployment no longer needs pnpm, the repository or a build on the server; the production guide installs from the archive.
- The CMS's folder is root's and read-only to the service; CI checks that a server run writes nothing in it.
- Out of scope, for when the repository opens: an official Docker image built from the same archive (x64 and arm64, without root, with a volume for the site), `npm create coreleaf` (which first needs a decision on which packages are public API and how transitive dependencies are pinned, since npm does not read the repository's lockfile), a chosen license and a final Drizzle before any public distribution, and a notice of a new version in the admin, then updating the core from it with signed archives.
