# Changesets

Every PR that changes a package's behavior adds a changeset:

```sh
pnpm changeset
```

Releases are **versioned and tagged in the repo, never published to npm**. Every package stays `"private": true` until the project name is final.

To cut a release from `main`:

```sh
pnpm changeset version   # bump versions and write CHANGELOGs
pnpm install             # refresh the lockfile
git commit -am "chore: release"
git tag @coreleaf/schema@0.1.0  # one tag per package bumped by `changeset version`
git push origin main --tags
```

Do not use `pnpm changeset tag`: it tags every package at its current version, including the `0.0.0` placeholders.
