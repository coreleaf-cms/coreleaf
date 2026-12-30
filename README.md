<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg">
    <img alt="CoreLeaf" src="brand/logo-light.svg" height="100">
  </picture>
</h1>

<p align="center">
  <a href="https://github.com/coreleaf-cms/coreleaf/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/coreleaf-cms/coreleaf/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/coreleaf-cms/coreleaf/actions/workflows/docs.yml"><img alt="Docs" src="https://github.com/coreleaf-cms/coreleaf/actions/workflows/docs.yml/badge.svg?branch=main"></a>
</p>

An open source, self-hosted CMS written in TypeScript. It reinvents WordPress: it keeps what makes WordPress versatile (themes and plugins installable from the admin, hooks everywhere, a template hierarchy) and fixes what hurts:

| WordPress                              | CoreLeaf                                                                                                                               |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Plugins with no declared permissions   | Plugins declare permissions from a closed list ([ADR 0004](docs/adr/0004-plugins-with-declared-permissions-and-two-trust-levels.md))   |
| Content stored as theme-dependent HTML | Content stored as a versioned, ProseMirror-compatible JSON tree ([ADR 0002](docs/adr/0002-prosemirror-compatible-content-document.md)) |
| Custom fields in `wp_postmeta`         | One typed table per collection ([ADR 0003](docs/adr/0003-entries-table-plus-one-table-per-collection.md))                              |
| Config mixed with content              | Settings stored apart from content, exportable to files                                                                                |
| Updates that break the site            | Plugins declare compatible CMS versions (`engines.cms`), checked before activation, and an update can be rolled back                   |

> [!WARNING]
> **CoreLeaf is an alpha, for developers. Do not use it in production.** Later versions may break compatibility, in the data, the configuration and the APIs, without a migration path.

## Start a site

You need Node 24.3 or later (24 or 26) and pnpm or npm, on Linux or macOS. On Windows, use [WSL2](https://learn.microsoft.com/windows/wsl/install).

```sh
pnpm create coreleaf my-site
cd my-site
pnpm dev
```

Then open http://localhost:3000/admin/ to create the administrator. With npm: `npm create coreleaf@latest my-site`, then `npm run dev`.

The site's folder holds its configuration (`cms.config.ts`), its theme (`themes/`), its `.env` and its data. The `blog` starter brings a theme and sample content; `blank`, a minimal theme to start from. Read [the documentation](https://coreleaf-cms.github.io/coreleaf/); its source is in [`apps/docs`](apps/docs). Begin with [Start here](https://coreleaf-cms.github.io/coreleaf/sites/start-here/), [Your first theme](https://coreleaf-cms.github.io/coreleaf/themes/first-theme/), [Your first plugin](https://coreleaf-cms.github.io/coreleaf/plugins/first-plugin/) and [Where CoreLeaf runs](https://coreleaf-cms.github.io/coreleaf/sites/where-it-runs/).

## Know before you try it

- **A plugin runs with full access to the server.** Its permissions limit what the CMS gives it, not what its code can do: it runs in the server's process, with Node's access to files, the network and the database. Install only plugins you trust, as you would an npm package.
- **Windows is not supported** except through WSL2.
- **Not there yet:** an importer from WordPress, a marketplace of plugins and themes, sandboxed plugins, recovering a password by email, and sample content for forms and maps.
- One server process per site, with SQLite or Postgres.

## Feedback

Questions, ideas and bugs go to [GitHub's issues](https://github.com/coreleaf-cms/coreleaf/issues): there is a template for a bug and one for feedback. A security problem goes through [the private channel in SECURITY.md](SECURITY.md), never an issue. CoreLeaf sends no telemetry.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to work on CoreLeaf itself: the monorepo, its commands and the rules a change follows. Every architecture decision is an ADR in [`docs/adr`](docs/adr/README.md); [`docs/architecture.md`](docs/architecture.md) is the architecture's reference.

## Support the project

CoreLeaf is free and open source. If it's useful to you, you can
[buy me a coffee](https://buymeacoffee.com/jfreites). Feedback and
bug reports help just as much.

## License

The code is under the [Apache License 2.0](LICENSE) ([NOTICE](NOTICE)); the starters in `starters/` are under [MIT-0](starters/LICENSE), so a site built from one owes nothing. The name CoreLeaf and its logo are trademarks, not licensed with the code: see [TRADEMARK.md](TRADEMARK.md).
