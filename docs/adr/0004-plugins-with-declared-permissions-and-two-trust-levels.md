# 0004. Plugins with declared permissions and two trust levels

- Status: Accepted
- Date: 2026-12-04
- Amended by: [0034](0034-plugin-permissions-and-scoped-context.md) (2026-12-13: the closed vocabulary of phase 4, per-collection content and `http:fetch` hosts)

## Context

A WordPress plugin runs with the full power of the process: it can read and write any table, call any function, make network requests and change other plugins' behavior. There is no way for a site owner to know what a plugin will do before installing it, and a plugin update can break the site or start doing something new without warning.

We want plugins installable from the admin, as in WordPress, without giving each of them full control of the site.

## Decision

### Manifest and permissions

- Every plugin and theme ships a **manifest** validated by `PluginManifestSchema` / `ThemeManifestSchema` in `@coreleaf/schema` (subpath `@coreleaf/schema/manifests` since phase 2): `name`, `version` (semver), `engines.cms` (semver range), `permissions` and `entry`. Themes also declare design `tokens`.
- **Permissions come from a closed list**: `content:read`, `content:write`, `media:read`, `media:write`, `settings:read`, `settings:write`, `http:fetch`. There are no wildcards. Anything not declared is denied.
- A plugin is only activated when the running CMS version satisfies `engines.cms`.
- An update that **requests new permissions is not activated** until an admin approves it.

### Two trust levels

1. **Developer-installed plugins** (installed through npm or committed to the repo) run **in the same process** as the core.
2. **Marketplace plugins** run **in a sandbox** and only talk to a host API that validates permissions. The sandbox arrives in phase 7.

### Permission-scoped context

Even in-process, each plugin receives a **context that only exposes the core APIs its manifest authorizes**. Plugins never receive the raw database or core internals; a call to an API outside their permissions fails.

This context does **not** prevent direct access to Node (filesystem, network, `process`): only the sandbox can do that. What it does guarantee is that permissions are enforced on **every CMS API**.

## Consequences

- Site owners can see what a plugin is allowed to do through the CMS, and updates cannot silently widen that access.
- Incompatible plugins are rejected before activation instead of breaking the site after an update.
- Every capability the core offers to plugins must be mapped to a permission; adding a permission is a contract change in `@coreleaf/schema`.
- Developer-installed plugins are trusted code: the permission context protects the CMS APIs, not the host. Real isolation from Node only exists for marketplace plugins, in phase 7.
- The sandbox has a cost (startup, serialization across the boundary) and limits what marketplace plugins can do synchronously, such as filters on hot paths.
- Still to decide in later phases: the sandbox technology (Extism or isolated-vm, phase 7), and finer-grained scopes such as per-collection permissions or `http:fetch` host allowlists.
