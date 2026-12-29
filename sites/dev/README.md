# The development site

The folder `pnpm dev` and `pnpm --filter coreleaf cli` use as the site's
folder (`CMS_SITE_DIR`, ADR 0061). It holds what a deployed site holds, and
nothing of the CMS:

- `cms.config.ts`, the site's code definitions;
- `.env`, copied from `.env.example`;
- `data/`, the database, the uploads and the encryption key, written by the server;
- `config/`, the exported configuration.

Other local sites go next to it, in `sites/<name>/`, which git ignores; run
one with `CMS_SITE_DIR=sites/<name> pnpm dev` (relative to the repository's
root). The server's `cli` and `start` scripts take an absolute path:
`CMS_SITE_DIR=$PWD/sites/<name>`.
