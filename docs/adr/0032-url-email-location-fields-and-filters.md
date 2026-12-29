# 0032. `url`, `email` and `location` fields, and filterable fields

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the owner's review of the task 0 decisions); 2026-12-09 (the task 9 plan: the field contracts below)

## Context

Decided on 2026-12-07 for phase 3: three new core field types, and filters in public listings, with an isolated test collection covering every supported filter type. They come last in the phase, independent of its exit criterion; this ADR fixes their contracts now so the template queries (ADR 0027) and the cache key (ADR 0028) can rely on them.

## Decision

### Field types

- **`url`:** a string of at most 2,048 characters, accepted when `isSafeHref` (`@coreleaf/schema`) accepts it: `http:` and `https:` URLs, `mailto:`, `tel:` and paths of the site. The contract validates, it does not rewrite: the value is stored as entered. A text column.
- **`email`:** a string validated as an email address, trimmed, at most 254 characters, stored as entered otherwise. A text column. The public API returns it like any other field: a collection that should not expose it marks the field private when that option exists; phase 3 adds no such option.
- **`location`:** `{ lat, lng, address? }`, `lat` in [-90, 90] and `lng` in [-180, 180], `address` text up to 500 characters (trimmed; empty is `null`). An address without both coordinates is an issue of the field, not of a coordinate. A location whose three parts are empty is `null`. Stored in three columns, `<field>__lat` and `<field>__lng` as double precision (`REAL` in SQLite) and `<field>__address` as text. Inside a `group`, in its child table, the same way.
- Admin inputs: `url` and `email` as typed inputs; `location` as latitude, longitude and address, and the base theme shows the address, or the coordinates with 5 decimals when there is none, with a "View on map" link built from a URL template. `maps.urlTemplate` is a core setting (Settings → General, lockable, OpenStreetMap by default): `https:` only, `{lat}` and `{lng}` required and no other placeholder, each replaced by the coordinate as a plain decimal number. It is a link: no map library and no tiles: no CSP change. An interactive map is a plugin block in phase 4.
- `color` is postponed: theme tokens already have a separate strict grammar. A dedicated non-image file type is postponed: existing `media` fields already store files and the base theme renders downloads.

### Filterable fields

Owner clarification (2026-12-10): filters apply only to first-level collection fields. Group subfields are excluded. Term archives that combine collections do not automatically apply collection-specific filters. Development uses isolated test fixtures, never user-created collections.

- `filterable: boolean` on the field in the collection contract, at the field's level (not under `admin`); it may grow into an object later. Allowed on `select`, `number`, `boolean`, `term`, `date` and `location`; elsewhere the definition is refused.
- Making a field filterable creates its index in the migration (for `location`, one index on `(lat, lng)`), with its dry run; removing it drops the index.
- The kind of filter follows from the type:
  - `select`: one or more options (any of);
  - `number` and `date`: a range, `min` and `max`, each optional;
  - `boolean`: yes or no;
  - `term`: one or more terms of the field's taxonomy (any of);
  - `location`: a bounding box `south,west,north,east`. A radius comes later.
- Query parameters, the same syntax in the public API and in `<Filters>`: `filter.<field>.min` and `filter.<field>.max` for ranges; the repeated value for options and terms (`filter.type=a&filter.type=b`), terms by slug; `filter.<field>.bbox` for an area.
- In the API, a filter on a field that is not filterable, or a value that does not parse, answers 400.
- On the public site, an invalid filter is dropped: the page renders without it, the form shows it empty, and it does not enter the cache key (ADR 0028). Neither a visitor editing the URL nor a crawler gets an error page. Unknown parameters are ignored.
- These parameters, normalized, are the only ones besides `page` that enter the page cache key.
- `<Filters>` in `@coreleaf/render`: an unstyled component for archive templates, a plain HTML form with `method="get"` that works without JavaScript, built from the collection's filterable fields.

## Consequences

- Listings filter on indexed columns only, so a public filter cannot trigger a scan of a large table.
- `location` stays plain numbers: no geospatial extension in SQLite or Postgres, and a bounding box is enough for "entries within this area".
- The `filter.` prefix keeps filter names apart from the API's own parameters (`limit`, `q`, `page`) whatever the field is called.
