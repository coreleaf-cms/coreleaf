# 0057. Deployment files, checked in CI

- Status: Accepted
- Date: 2026-12-21

## Context

A site runs on a small Linux machine behind Cloudflare: Node, a systemd service, Cloudflare Tunnel or a reverse proxy, a bucket for media. A guide that lists commands goes stale without anyone noticing, and a mistake in a production config shows only when the server is started on the real machine.

## Decision

- **`deploy/` holds what a deployment installs:** the systemd unit (`cms.service`), the environment's example (`cms.env.example`), the site's production config for each way of reaching the server (`cms.config.ts` behind a local tunnel, `cms.config.proxy.ts` behind Caddy, `cms.config.docker.ts` with `cloudflared` in a container), the tunnel's config, a Caddyfile and a Compose file for `cloudflared`. Identifiers stay neutral: the service, user and folders are `cms`.
- **`deploy/steps.sh` is the guide's commands,** one shell function per step, each between `# #region` markers. The guide "Running in production" shows every step and file from there (`<Excerpt>` now reads `#` markers as well as `//`), so it cannot show a command that is not in the file.
- **`cli config check`** reads the environment and `cms.config.ts` without starting the server nor opening the database, and says what the server would start with: the base URL and whether it is https, the address it listens on, the trusted proxies, the database, the media storage and the encryption key's source. A problem a start would hit exits with 1: an invalid environment or config, a tunnel asked to listen on a public address (ADR 0053), a media credential that is not set (ADR 0023).
- **A workflow of its own (`deploy.yml`) runs the guide in a clean Debian container:** the steps a container can run (Node with its checksum, pnpm, the user, the build, the environment, the config check, `systemd-analyze verify` of the unit), the other two configs checked, a tunnel refusing a public address, `cloudflared tunnel ingress validate`, `caddy adapt`, and the memory measured on Linux. It runs only when what it checks changes, or by hand, to spend CI minutes where they tell something.
- **What a container cannot run is a checklist in the guide,** for the owner of the machine: the swap, the firewall, the services running, the tunnel's login, the headers seen through Cloudflare, a reboot, the memory on the real machine, an update with a migration.
- **The server's production config is not versioned with the code:** `apps/server/cms.config.ts`, where a deployment installs it, is ignored by git.

## Consequences

- A change to the deployment files, the config's checks or the dependencies runs the guide again; a change elsewhere does not, and can break a step until the next run, or one by hand.
- The container's checks are not the machine's: systemd does not run in it, nor does Cloudflare. The checklist covers that, by hand.
- An origin exposed to Cloudflare goes through Caddy with a loopback CIDR; the `"cloudflare"` preset was removed for fitting only plain HTTP to the origin (ADR 0053).

## Amendment (2026-12-23, ADR 0061): installed from the release archive

- **The guide installs the release archive,** not the repository: no clone, no pnpm and no build on the machine. The CMS is unpacked in `/opt/cms/releases/<version>/` behind the link `/opt/cms/current`; the site's folder is `/srv/cms` (`cms.config.ts`, `.env`, mode 640, root and the `cms` group); the data stays in `/var/lib/cms`. The unit sets `CMS_SITE_DIR` and `NODE_ENV` and runs `/opt/cms/current/dist/main.js`; the server reads the site's `.env` itself, so the unit has no `EnvironmentFile`.
- **The archive carries `deploy/`,** steps included: the steps are the same file in the repository and on the machine.
- **Updating and going back are steps:** `update` checks the checksum, unpacks the new version, runs `cms config check` with it on the site and moves the link; `restart` restarts the service; `rollback` moves the link back and, when the update migrated the database, puts the copy taken before migrating in place. `stop` and `restart` surround it.
- **The workflow builds the archive first,** keeps it as a private artifact, and installs it in the clean Debian from its own steps, without pnpm and without the repository but for the check's script. On top of what it ran: the CMS's folder read-only while the server runs as `cms`, the site answering, a plugin uploaded and activated, an image's variants made, nothing written in `/opt/cms`, an update to a later version with one more migration (built for the test from the same archive, never kept) and the rollback with its copy.
- **The memory and the render** are measured in the job that builds the archive, from the repository; they are not steps of the guide any more, which has no repository.
- **A deployment's `cms.config.ts`** lives in its site's folder, never in the repository's: the ignore entry for `apps/server/cms.config.ts` is gone.
