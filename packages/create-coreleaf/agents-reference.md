<!-- Generated from CoreLeaf's sources with its docs' reference: never edit it by hand. -->

## Every command

Run them as `npx cms <command>` (or `pnpm cms <command>`) in this folder.

```text
Usage:
  cms dev [--port <n>]              the server in development for the site's folder: its
                                    themes reload on save, and a change to cms.config.ts or
                                    .env starts it again. Says so when the port is in use
  cms start                         the server in production (NODE_ENV=production, unless
                                    the environment says otherwise)
  cms pack <folder> [out.zip]       packs a theme or a plugin into the zip the admin uploads,
                                    then checks it as an upload; exits with 1 on a problem.
                                    A plugin's zip holds what files of its package.json lists
  cms check <folder|zip> [--json] [--upload]
                                    checks a theme or plugin package without a site: its
                                    manifests and what its islands import; exits with 1 on
                                    a problem (theme check, plugin check: the same). With
                                    --upload, or in a folder without node_modules, as a zip
                                    uploaded from the admin: its server code imports by name
                                    only what the server shares, and bundles the rest. A
                                    .zip is read as the admin reads an upload, and checked
                                    as one; its files' hash names the version it would be
  cms reset-password <email>        the new password is read from stdin
  cms config check                  checks the environment and cms.config.ts without starting
                                    the server nor opening the database: the address it listens
                                    on, its proxies, the media storage's credentials; exits
                                    with 1 on a problem
  cms config status                 exits with 1 on drift or on a secret that cannot be decrypted
  cms config export                 writes the config folder (CMS_CONFIG_DIR)
  cms config import [--prune] [--yes]
                                    shows the plan, asks for confirmation (--yes skips it)
  cms backup <file.tar.gz> [--include-bucket-media]
                                    a copy of the running site (SQLite): its database, the
                                    uploaded plugins and themes, the local media and, with
                                    the option, a bucket's; never the encryption key. Written
                                    with mode 600: it holds users and submissions
  cms restore <file.tar.gz> [--without-key]
                                    puts a backup on an empty site, with the server
                                    stopped. Without the backup's key it stops, unless
                                    --without-key: then the secrets are left out, to be
                                    written again, and a new key file is created
  cms key generate                  creates the encryption key file in CMS_DATA_DIR
  cms media process                 processes images stored without sharp and makes missing
                                    or outdated image variants (WebP); exits with 1 when
                                    one fails or an old file cannot be removed

The site's folder is CMS_SITE_DIR (default: the current directory). Its .env is read
under the environment's own variables, and every relative path starts from it.
```

## The data a template sees

Every variable a Liquid template sees at its top level; their fields, the filters and the tags are in the [theme data reference](https://github.com/coreleaf-cms/coreleaf/blob/main/apps/docs/src/content/docs/reference/theme-data.md).

| Variable | Type | What it holds |
| --- | --- | --- |
| `site` | object | The site |
| `request` | object | The page being shown |
| `page` | object or `nil` | The page's entry; `nil` on a listing |
| `post` | object or `nil` | The same entry when it is a post (its collection is the posts' index); `nil` otherwise |
| `listing` | object or `nil` | `nil` on an entry's page |
| `term` | object or `nil` | `nil` but on a term's page |
| `menus` | object | The theme's menu locations, by name: `menus.header`; empty when none is set |
| `settings` | object | The theme's settings, by name, as `theme.json` declares them |
