# 0030. Theme tokens and their grammar

- Status: Accepted
- Date: 2026-12-07
- Amended: 2026-12-07 (the owner's review of the task 0 decisions and the plan of task 2)

## Context

Theme tokens (colors, typography, spacing) are editable from the admin, validated by schema (architecture). A token's value ends up inside a stylesheet served to every visitor (ADR 0029). A free string there is a CSS injection: `red; } body { display: none`, a `url(` that leaks visits to a third party, a comment that swallows the next rule, or a remote font that tracks visitors. The phase 0 contract (`ThemeTokensSchema`) accepts `rgb()`, `hsl()`, `oklab()` and a free `font-family` string; it was never used.

## Decision

### Grammar

Every token has a kind, and each kind a strict grammar, checked by Zod in `@coreleaf/schema`. A value outside it is refused with a field error naming the token.

- **Color:** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, or `oklch(L C H)` / `oklch(L C H / A)` with numbers only (`L` a percentage or 0–1, `C` a non-negative number, `H` a number in degrees, `A` 0–1 or a percentage). Nothing else: no names, no `rgb()`, `hsl()`, `var()` or `calc()`.
- **Length:** `0`, or a non-negative number with at most 4 decimals and a unit from `px`, `rem`, `em`, `%`.
- **Font:** the id of a family the theme declares in `theme.json` `fonts`; never a family written in the admin. Each declared family is either a system stack (a list of names from an allowlist of generic families and system fonts) or a self-hosted family whose `woff2` files are among the theme's assets, with weights and styles. Remote fonts (Google Fonts or any other origin) are not allowed; `font-src 'self'` enforces it (ADR 0029).
- Never, in any kind: `url(`, `;`, `{`, `}`, `/*`, `*/`, `<`, `\`, or a free value.

`ThemeTokensSchema` changes accordingly (a breaking change of a 0.x contract that no theme uses yet): `colors` and `spacing` keep their names, `typography` refers to font ids and weights (`{ font, weight }`). The grammar, the fonts and the paths inside a package live in the main entry of `@coreleaf/schema`, which `@coreleaf/render` imports; the manifest stays in `@coreleaf/schema/manifests`.

A font in `theme.json` `fonts` is `{ kind: "system", label, stack }` or `{ kind: "self-hosted", label, family, faces: [{ path, weight, style }], fallback }`. `family` has letters, digits, spaces and `-` only; `stack` and `fallback` name only allowlisted system fonts. A face is a `woff2` or `woff` file among the theme's assets.

### Overrides

- The theme's `theme.json` holds the defaults. The admin (Appearance → Tokens, capability `theme:manage`) stores overrides in the setting `theme.tokens.<theme name>`, so switching themes keeps each theme's values. Overrides are validated against the active theme's token list and the grammar; an unknown token or a font the theme does not declare is refused.
- Each available theme registers its own setting `theme.tokens.<theme>` at boot, with a schema built from its tokens, so overrides get field errors and the lock model of ADR 0025.
- `theme.tokens.<theme>` is config: it is exported. An import with the overrides of a theme the target site does not have stores them anyway, with a notice, and never fails; when the theme appears, they are used.
- When a theme is updated and a stored override no longer exists, or no longer passes the new schema, it is ignored and the default is used: the render never fails because of it. The tokens screen shows a notice listing the dropped values.
- The admin's color picker produces hex.
- The admin's form is generated from the token schema, with samples (colors, type specimens, spacing) rendered inside the admin, not by loading the site.

### Serialization

- Tokens become CSS custom properties in `/assets/site/tokens.<hash>.css` (ADR 0029): `--color-<name>`, `--space-<name>`, `--font-<name>` (and `--font-<name>-weight`), written by `tokensStylesheet` in `@coreleaf/render`, which parses every value again with the grammar and throws on anything else. The theme's stylesheets use the variables.
- The core writes the `@font-face` rules of the self-hosted fonts in the same file, one per face, with `font-display: swap` and a `url()` to the face's hashed asset. That `url()` is built by the core, never taken from a value a user wrote.
- Tests feed injection payloads (`red;}body{x:y`, `url(https://x)`, `/*`, `</style>`, `\` escapes, a remote `@font-face`) through the API and the serializer; all are refused.

### Capabilities

`theme:manage` (the active theme and its tokens, `admin` only) and `menus:manage` (ADR 0031; `admin` and `editor`) join the closed list of built-in capabilities in `@coreleaf/schema`, a minor change of that contract (ADR 0009).

## Consequences

- No token can carry CSS beyond its value; the stylesheet is safe to serve from the cache to everyone.
- Designers lose named colors, `rgb()` and `hsl()`; hex and `oklch()` cover every color, and `oklch()` is the better space for palettes.
- A theme that wants a new font ships its files; the admin cannot add fonts, by design.

## Amendment (2026-12-07, phase 3 step 2c): the settings of the tokens

- **The key keeps the package name.** `theme.tokens.<package name>` (`theme.tokens.@acme/theme-dusk`) is the one exception to the camelCase setting keys of ADR 0025, so a theme's overrides never collide with another's.
- **Overrides only.** The setting holds what the site changed, by group, `{}` by default; the stylesheet lays it over the theme's `theme.json` defaults. Its schema comes from the theme's manifest: its own tokens, its own fonts, and a weight one of the font's faces has.
- **A theme that changes: one token at a time.** The setting is written against the theme's current tokens (the admin cannot write a token the theme does not declare), but read by the grammar alone (the setting's `read` schema, ADR 0025), so every override stays stored. When the stylesheet is built, each override is checked on its own against the theme's current schema (`resolveTokens`): one whose token the theme no longer declares, or that no longer validates (a font it dropped), is ignored and its token takes the default, and Appearance → Tokens says so; the others still apply. If a later version accepts it again, it is back. A user who customized ten colors does not lose them because the theme's author removed one token.
- **Export and import keep them all.** The export writes every stored override that passes the grammar. An import stores them, with a notice naming those the theme here does not accept.
- **A theme the site does not have.** An import checks the value with the grammar alone (`ThemeTokenOverridesSchema`), stores it with a notice, and the export writes it back, so the config round-trips. When the theme appears, it registers the setting and the stored value is used.
