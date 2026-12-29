# 0009. Roles as sets of capabilities

- Status: Accepted
- Date: 2026-12-04

## Context

A CMS needs different people to do different things: an admin configures the site, an editor manages everyone's content, an author publishes their own posts, a contributor writes drafts for review. WordPress models this with roles built from capabilities, which works well and is familiar. Plugins also need to protect their own features with permissions of their own.

Plugin **permissions** (ADR 0004) are a different concept: they limit what a plugin's code may do. This ADR is about what a **user** may do.

## Decision

### Capabilities

- A capability is a string `domain:action`, validated by `CapabilitySchema` in `@coreleaf/schema` (lowercase; the action may use `_`).
- Names are chosen so they can later take a **scope** without being renamed: `content:edit` today means "in every collection", and `content:edit:<collection>` can be added later to mean "in that collection only". A role that has the unscoped name keeps covering every collection. The schema reserves the optional third segment now, but phase 1 only grants unscoped capabilities.
- Built-in capabilities in phase 1:

| Capability              | Allows                                                    |
| ----------------------- | --------------------------------------------------------- |
| `content:create`        | Create entries                                            |
| `content:edit`          | Edit own entries                                          |
| `content:edit_others`   | Edit entries authored by other users                      |
| `content:publish`       | Move entries to `published`, `scheduled` or `archived`    |
| `content:delete`        | Trash, restore and delete own entries                     |
| `content:delete_others` | Trash, restore and delete entries authored by other users |
| `content:read_private`  | Read other users' entries that are not published          |
| `media:upload`          | Upload media and edit own media                           |
| `media:edit_others`     | Edit and delete media uploaded by other users             |
| `terms:manage`          | Create, edit and delete taxonomy terms                    |
| `singletons:edit`       | Edit singletons                                           |
| `collections:manage`    | Create and change collections, singletons and taxonomies  |
| `settings:manage`       | Change settings                                           |
| `config:manage`         | Export and import config                                  |
| `users:manage`          | Create, edit and delete users and change their roles      |

- The built-in capabilities are a **closed list** in `@coreleaf/schema` (`BUILT_IN_CAPABILITIES`, `BuiltInCapabilitySchema`). Neither the core nor plugins add names to the built-in domains (`content`, `media`, `terms`, `singletons`, `collections`, `settings`, `config`, `users`).
- "Own" means `entries.author` (or `media.created_by`) is the current user.
- Assigning existing terms to an entry only requires permission to edit that entry.

### Roles

Phase 1 has four fixed roles, defined in code:

- **admin:** every capability, including those registered later by plugins.
- **editor:** every `content:*` capability, `media:upload`, `media:edit_others`, `terms:manage` and `singletons:edit`.
- **author:** `content:create`, `content:edit`, `content:publish`, `content:delete` and `media:upload`.
- **contributor:** `content:create`, `content:edit` and `content:delete`. Without `content:publish`, a contributor can only move their own entries between `draft` and `review`.

Each user has exactly one role, stored as a field on the user table through Better Auth's `additionalFields` (`input: false`, so users cannot set it themselves). Custom roles created from the admin come later.

### Enforcement

- **Where:** `@coreleaf/core` checks capabilities in every service operation, before any hook runs, so every entry point is protected: the HTTP API, plugins and scripts. The HTTP layer only authenticates and passes the user to the core.
- **Better Auth's role:** Better Auth handles authentication: sign-in, sessions and the user table. Its own access-control plugins are not used, so the CMS has one authorization model.
- **Status transitions:** they are checked against capabilities too, so changing an entry's status is not just an edit.
- **Plugin capabilities:** plugins extend the set with capabilities in domains of their own (`seo:edit_meta`, `forms:view_submissions`). The contract lives in `@coreleaf/schema`: `PluginCapabilitySchema` (unscoped, never in a built-in domain) and `CapabilityDefinitionSchema` (name, description and the roles that receive it by default; `admin` always does). The registry that collects them, rejects duplicates between plugins and maps roles to capabilities lives in `@coreleaf/core`. The plugin-facing API arrives in phase 4; phase 1 builds and tests the registry.
- **Relation to plugin permissions:** a plugin operation needs both checks. The plugin needs the permission in its manifest (ADR 0004), and the user it acts for needs the capability.

## Amendment (2026-12-04, phase 1 task 8)

- **Actors.** Every service operation takes an `actor`: a user (`{ type: "user", id, role }`), `anonymous` (reads published content only) or `system` (every capability). Actors are frozen objects, also in hook payloads, so a plugin cannot raise its own permissions. `SYSTEM_ACTOR` is only for boot, CLI scripts and tests; HTTP route handlers act for the session's user.
- **Reading.** An actor sees its own entries, published entries outside the trash, other unpublished entries with `content:read_private`, and other users' trashed entries with `content:delete_others`. An entry the actor may not see is reported as not found, so its existence does not leak. Reading terms and singletons needs no capability. Public responses never include a user's email or private data: authors are exposed as a public profile (id and name). Previews of drafts for anonymous visitors come in phase 3, with tokens.
- **Live content.** Changing or trashing an entry that is `published` or `scheduled` also needs `content:publish`, even when it is the actor's own, because it changes the public site. Moving an entry into or out of `published`, `scheduled` or `archived` needs `content:publish`; without it, an actor moves entries only between `draft` and `review`. Restoring a revision is an edit.
- **Revisions** of an entry are listed for actors that may edit it.
- **Hooks.** The checks run before any hook and again on the input that the `before*` filters return, so a filter cannot publish for an actor that may not.
- **Errors.** `UnauthenticatedError` (code `unauthenticated`, 401) for `anonymous` and `ForbiddenError` (code `forbidden`, 403, with the missing `capability`) for users.

## Amendment (2026-12-14, phase 4 step 3i): `member`

The owner added a fifth built-in role, `member`, for people who sign in to the public site (Memberships, ADR 0042):

- **No capability.** The API answers 403 to anything that needs one, as to any user without it.
- **Never an author:** not listed by `GET /api/authors`, and it cannot own content.
- **The admin says so:** after signing in, a member sees "Your account has no access to the admin" with "Sign out", never a raw 403.
- The users screen creates and filters members, in English and Spanish.
- `cms_users.role`'s check takes it. On SQLite that rebuilds the table, so the migrations now run with foreign keys off and are checked with `PRAGMA foreign_key_check` once in: otherwise dropping `cms_users` inside the migration's transaction would have run `ON DELETE CASCADE` on sessions and accounts.

## Amendment (2026-12-20, phase 4 step 5d-1): a plugin's own capabilities

- **Declared in `plugin.json`**, read without running code: `capabilities: [{ name, label }]`, at most 16. The name is `<namespace>:<action>`: the domain is the plugin's namespace, never a built-in domain; the label takes the translated labels' schema (`{ label, translations }`).
- **Held by the admin only.** Roles stay fixed in code, so no other role holds them; giving them to other roles is future work.
- **They exist while the plugin runs:** registered when it is activated and removed when it stops. While it is inactive the admin does not show them (the session's capabilities and the plugin's card), and its routes are not served.
- **The only names a plugin may need besides the core's:** a route's `access.capability` and an admin page's `capability` are a built-in capability or one the plugin declares. A route that needs another refuses the activation; an admin page, the manifest.

## Consequences

- The model is familiar to WordPress users and simple to explain.
- In phase 1, capabilities apply to every collection at once: an author can publish in any collection. Per-collection capabilities extend the names later (`content:publish:products`) without renaming any existing capability or changing the role model.
- Keeping authorization out of Better Auth means one place to audit permissions, at the cost of not using its access-control features.
