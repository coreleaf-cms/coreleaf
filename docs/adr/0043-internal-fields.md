# 0043. Internal fields

- Status: Accepted
- Date: 2026-12-13

## Context

Every value of an entry is public today: the public API, template queries and the base theme's fields list all show it, so an editor cannot keep a field such as "internal notes" off the site (noted 2026-12-09). Forms (submission notes) and Memberships (the level that restricts an entry) need fields only editors see. Phase 4 brings `public: false`.

## Decision

- `public: false` on a field of a collection or singleton, at the field's level, additive. A missing `public` means `true`, so stored definitions and their hashes do not change.
- An internal field is **left out of**:
  - the public API's responses;
  - template queries and `fields()`;
  - the sitemap and the feed;
  - public filters: an internal field cannot be `filterable`.
- It stays in the admin's API and forms for users who can read the entry. The admin marks it "Internal".
- Making a field internal, or public again, is a definition change with its usual plan. It needs no migration of data, and it invalidates the cached pages of that collection.

## Amendment (2026-12-14, phase 4 step 3b)

- **Who gets the values.** Entries: actors with `content:edit` (every built-in role) and the system (plugins with the permission). Singletons: actors with `singletons:edit`. Everyone else, anonymous visitors included, gets the values without the internal fields: the services leave them out on `get` and `list`, so template queries, expanded relations, the route's entry, listings, the feed and the REST API (which read as the visitor) never see them. A preview shows the page as the public will, whoever asks.
- **Top-level fields only.** `public` on a subfield is refused (a subfield goes with its group), as `filterable` is.
- **The slug source is always public.** The field entry slugs come from (`slugSource`, else the first required `text` field) is the entry's title and its search text: making it internal is refused, as a field error at `fields.<i>.public`.
- The admin's field editor offers "Internal", which clears `filterable`; the entry and singleton forms mark the field "internal, not shown on the site".

## Consequences

- Plugins and editors can keep working data next to content without exposing it.
- `public: false` is about visibility, not secrecy: values are stored like any other field, readable by anyone with access to the admin or the database. Secrets go in settings (ADR 0039).
