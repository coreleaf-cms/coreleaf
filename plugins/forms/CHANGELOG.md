# @coreleaf/plugin-forms

## 0.6.1

### Patch Changes

- @coreleaf/plugin-kit@0.6.1

## 0.6.0

### Minor Changes

- 18bce69: `cms restore` puts a backup on an empty, stopped site; without the backup's key, `--without-key` leaves the secrets out and System lists them. A secret a plugin makes can be declared `"generated": true`.
- afd868f: A plugin's block loads its data wherever the page renders it: in a singleton the layout shows, or in an entry a template's query brings, and the page is still cached. At most 30 loads a page within 2 s; a block shown with its fallback is a notice in System. A block's render gets `appearance`, so the same form can show twice on a page with ids of its own.
- 7433696: Forms emails each submission to the addresses a form lists, with the visitor's address as the reply-to (ADR 0059); a submission never fails because of its email. A bundled plugin's new permissions are granted with the core's update, with a notice in System (ADR 0045). Settings › Email shows the mail server read-only and sends a test message to the admin who asks.

### Patch Changes

- 75726cc: The entry editor's saving actions sit in its header, next to the entry's status; the Tokens screen's reset buttons start their name with their visible text; a plugin's page no longer marks Plugins as current in the sidebar. The pages tree's "Move to…" buttons, likewise.
- 9462ca5: The Forms and Submissions pages use admin-ui's table, badge, row menu, empty state and confirmation.
- e8eb451: A plugin can declare an `icon` in `plugin.json`, a name from the list of lucide's icons the CMS draws; `cms check` warns of one it does not have. The Plugins screen shows it on each plugin, with the version beside the name, the state as a badge, permissions grouped with their full text under "View details", the rarer actions and uninstalling in a "…" menu, filters, and uploads in a modal.
- Updated dependencies [afd868f]
- Updated dependencies [a859970]
- Updated dependencies [782be06]
- Updated dependencies [97e58d7]
- Updated dependencies [7433696]
- Updated dependencies [321ddc9]
  - @coreleaf/plugin-kit@0.6.0

## 0.2.0

### Minor Changes

- The bundled forms plugin: forms made in the admin with a field editor, a block that shows one, submissions checked against the stored form and kept with their consent, retention, a streamed CSV export with neutralized cells, and a webhook signed with HMAC-SHA256 whose secret the plugin makes. Its block is an island that sends with `fetch` and shows the server's issues by each field; without JavaScript it is a plain form.

### Patch Changes

- Updated dependencies [0ad7a9d]
- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies [6382a65]
- Updated dependencies [632c568]
- Updated dependencies [740e49a]
- Updated dependencies [79ae2a1]
- Updated dependencies [940a76e]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies [a1196fd]
- Updated dependencies [45c9cff]
- Updated dependencies [713dc5c]
- Updated dependencies [6c96182]
- Updated dependencies [808ef4d]
  - @coreleaf/plugin-kit@0.4.0
