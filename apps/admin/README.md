# @coreleaf/admin

The admin: a single-page app with React, Vite, TanStack Router and TanStack Query ([ADR 0018](../../docs/adr/0018-admin-single-page-app.md)). Its UI comes from [`@coreleaf/admin-ui`](../../packages/admin-ui).

- `pnpm dev` (from the root) starts the server on <http://localhost:3000> and the admin on <http://localhost:5173/admin/>. Vite proxies `/api` and `/media` to the server and presents the server's origin, so the server's origin check accepts the admin's writes.
- `pnpm build` writes the admin to `dist/`. The server serves that build under `/admin`; production runs no Vite.
- Signed-out visitors are sent to `/admin/sign-in`, or to `/admin/install` while the site has no users ([ADR 0024](../../docs/adr/0024-web-installer.md)): open the link the server prints in its log, which carries the setup token in its fragment. The navigation shows the sections the user's capabilities (`GET /api/me`) allow; the server still checks every request.
- Text is in the `core` message namespace (`src/messages.ts`), in English and Spanish. The language is the browser's until users can choose one.
- `pnpm --filter @coreleaf/admin test:e2e` runs the Playwright tests after `pnpm build`. They start two sites: one whose first admin comes from the environment, and one without users, started from source by `apps/server/src/e2e-site.ts`, for the installer and the settings.
