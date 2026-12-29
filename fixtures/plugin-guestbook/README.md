# Guestbook (test fixture)

A plugin that is **not bundled**: the phase 4 exit test (task 6) uploads it as a zip, as a third party would, and takes it through install, update, rollback, deactivation and reactivation.

- **What it does:** a block, `guestbook/book`, shows the latest signatures and a form to sign them; the public form `sign` stores them in its table `signatures`; its settings choose the greeting and how many signatures show; an island counts what is left of the message.
- **Two editions, one source.** Each has its own static manifest, `manifests/<edition>/plugin.json` and `package.json`, the contract a zip carries and the server checks before any code runs. `pnpm build` (`build.ts`) builds both into `dist/<edition>/`, with the edition as a constant of the build. Edition 1.1.0 adds a column (`from_place`), a field for it, and a job that does nothing, with the `jobs` permission it needs, so its update asks for approval.
- **Only what an upload may import:** `@coreleaf/plugin-kit`, preact and zod, given by the server; its browser code only preact, given by the page. `scripts/check-boundaries.ts` checks it, and that it stays private and no package depends on it. The real barrier is `cli check --upload` on its zip.
- **Its form's rate limit** is 10 a minute from one address: a real public form's value, since the developer documentation will start from this plugin, with room for the exit test's signatures.
- **Packing:** `node scripts/pack-plugin.ts fixtures/plugin-guestbook <edition> <out.zip>` from the repository's root, after `pnpm build`; then `pnpm --filter coreleaf cli check <out.zip>` reads and checks it as the admin would. CI does both for each edition.
