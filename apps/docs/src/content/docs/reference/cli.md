---
title: "CLI"
description: "The server's command line."
sidebar:
  order: 4
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`apps/server/src/cli.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/apps/server/src/cli.ts). Do not edit it: change the source and run it again.
:::

The CLI runs on the server, with its database, as the system: `pnpm --filter coreleaf cli <command>` in the repository. Its usage, as it prints it:

```text
Usage:
  cli dev [--port <n>]              the server in development for the site's folder: its
                                    themes reload on save, and a change to cms.config.ts or
                                    .env starts it again. Says so when the port is in use
  cli start                         the server in production (NODE_ENV=production, unless
                                    the environment says otherwise)
  cli pack <folder> [out.zip]       packs a theme or a plugin into the zip the admin uploads,
                                    then checks it as an upload; exits with 1 on a problem.
                                    A plugin's zip holds what files of its package.json lists
  cli check <folder|zip> [--json] [--upload]
                                    checks a theme or plugin package without a site: its
                                    manifests and what its islands import; exits with 1 on
                                    a problem (theme check, plugin check: the same). With
                                    --upload, or in a folder without node_modules, as a zip
                                    uploaded from the admin: its server code imports by name
                                    only what the server shares, and bundles the rest. A
                                    .zip is read as the admin reads an upload, and checked
                                    as one; its files' hash names the version it would be
  cli reset-password <email>        the new password is read from stdin
  cli config check                  checks the environment and cms.config.ts without starting
                                    the server nor opening the database: the address it listens
                                    on, its proxies, the media storage's credentials; exits
                                    with 1 on a problem
  cli config status                 exits with 1 on drift or on a secret that cannot be decrypted
  cli config export                 writes the config folder (CMS_CONFIG_DIR)
  cli config import [--prune] [--yes]
                                    shows the plan, asks for confirmation (--yes skips it)
  cli backup <file.tar.gz> [--include-bucket-media]
                                    a copy of the running site (SQLite): its database, the
                                    uploaded plugins and themes, the local media and, with
                                    the option, a bucket's; never the encryption key. Written
                                    with mode 600: it holds users and submissions
  cli restore <file.tar.gz> [--without-key]
                                    puts a backup on an empty site, with the server
                                    stopped. Without the backup's key it stops, unless
                                    --without-key: then the secrets are left out, to be
                                    written again, and a new key file is created
  cli key generate                  creates the encryption key file in CMS_DATA_DIR
  cli media process                 processes images stored without sharp and makes missing
                                    or outdated image variants (WebP); exits with 1 when
                                    one fails or an old file cannot be removed

The site's folder is CMS_SITE_DIR (default: the current directory). Its .env is read
under the environment's own variables, and every relative path starts from it.
```
