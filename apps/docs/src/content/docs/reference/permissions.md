---
title: "Permissions"
description: "The closed vocabulary of what a plugin may do."
sidebar:
  order: 1
---

:::note[Generated]
Written by `pnpm --filter @coreleaf/docs reference` from [`packages/schema/src/permissions.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/schema/src/permissions.ts), [`packages/schema/src/manifest.ts`](https://github.com/coreleaf-cms/coreleaf/blob/main/packages/schema/src/manifest.ts). Do not edit it: change the source and run it again.
:::

A plugin declares what it may do under `permissions` in `plugin.json`; anything it does not declare is denied, and there are no wildcards. A permission without a scope takes `true`. The admin shows each one in words before a plugin is installed, and an update that adds one waits for approval. See [ADR 0034](https://github.com/coreleaf-cms/coreleaf/blob/main/docs/adr/0034-plugin-permissions-and-scoped-context.md).

| Permission | Scope | What it allows |
| --- | --- | --- |
| `content:read` | object with `collections` | Read the content of the collections it lists. |
| `content:write` | object with `collections` | Create, edit and trash content of the collections it lists. |
| `content:define` | object with `slugs` | Its own content types (ADR 0044): exactly the slugs its manifest declares. |
| `media:read` | — | Read the media library. |
| `media:write` | — | Change alt text and delete media. |
| `tables` | — | Keep data in its own tables (ADR 0035). |
| `settings` | — | Keep its own settings and secrets (ADR 0039). |
| `api:routes` | — | Add API routes of its own, under its name (ADR 0038). |
| `forms:public` | — | Receive public form submissions (ADR 0040). |
| `webhooks:incoming` | — | Receive webhooks from other services. |
| `http:fetch` | object with `hosts` | Make requests to other servers: the hosts it lists, or the host of one of its settings (ADR 0034). |
| `jobs` | — | Run scheduled jobs. |
| `mail:send` | — | Send mail from the site's address to any address (ADR 0059). |
| `render:head` | — | Add tags to the head of public pages (ADR 0048). |
| `render:csp` | object with `img-src`, `connect-src` | Let visitors' browsers load images or data from origins its settings give, by directive, on the pages that show its blocks (ADR 0049). |
| `redirects` | — | Redirect paths of the public site. |
| `admin:ui` | — | Add screens and panels to the admin, which run with the user's session (ADR 0037). |
| `cache:visitor` | — | Vary cached pages by visitor (ADR 0028). |
