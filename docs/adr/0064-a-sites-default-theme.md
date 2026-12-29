# 0064. A site's default theme

- Status: Accepted
- Date: 2026-12-28
- Amends: [0026](0026-theme-package-and-static-manifest.md)

## Context

A starter brings a theme of its own, in the site's `themes/` folder, and the site should use it from its first start. The active theme is the setting `theme.active`, whose default is the base theme. A setting fixed in `cms.config.ts` is locked in the admin: fixing `theme.active` there would make the starter's theme active, but nobody could then choose another theme in Appearance, the base theme included. A site needs a way to say which theme it starts with, without taking that choice away from its administrators.

## Decision

`cms.config.ts` takes `defaultTheme`: the package name of a theme the site has, the base theme or one listed in `themes`. It changes only the default of `theme.active`.

- **Order.** `theme.active` fixed in `settings` wins, then the theme chosen in Appearance, then `defaultTheme`, then the base theme. A site without `defaultTheme` behaves as before.
- **A choice is a choice.** Choosing a theme in Appearance stores it, even when it is the base theme: a site whose administrator chose the base theme stays on it after a restart.
- **Never stored.** `defaultTheme` is code. A `theme.active` that was never chosen is left out of the configuration export, so the files never turn the default into a choice, and changing `defaultTheme` shows no difference in Config files. A chosen one is exported as before.
- **A theme that is gone.** When the theme `theme.active` names is no longer on the site (removed from `themes`, or its folder deleted), the site uses `defaultTheme`, with a notice in System.
- **A theme that breaks.** A theme that is on the site but does not load still falls back to the base theme, as ADR 0026 says: the broken one could be the default.
- **A name the site does not have.** The site starts with the base theme and System says why. `cms config check` reports it as a problem, and notes that `defaultTheme` has no effect while `settings` fixes `theme.active`.
- **Content packs** (ADR 0063) set the theme settings and menu locations of the active theme, as resolved here.

## Consequences

- A starter declares its theme in `themes` and `defaultTheme`, and its site starts with it. The base theme stays in Appearance for whoever prefers one that is updated with the CMS.
- A theme fixed in `settings` is stored at boot, as every fixed setting is: removing the lock leaves that theme active until someone chooses another. `defaultTheme` takes over only on a site where nobody chose a theme.
- A site that sets `defaultTheme` after an export whose files carry the old default of `theme.active` sees one difference in Config files, the key that is no longer exported.
- `defaultTheme` names a theme of the site's code: an uploaded theme with that name is used, but `cms config check`, which opens no database, cannot see it and reports a problem.
