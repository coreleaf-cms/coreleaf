# 0019. Admin components and design tokens

- Status: Accepted
- Date: 2026-12-05

## Context

The admin needs a component library in phase 2. Plugins will add admin pages in phase 4, as WordPress plugins do with `@wordpress/components`. The chosen base is shadcn/ui: Radix primitives styled with Tailwind, with the component code copied into the repository instead of installed.

Tailwind generates only the classes it finds in the files it scans when the admin is built. A plugin installed later is not scanned, so Tailwind classes written by a plugin would have no CSS.

## Decision

- The components live in a package, `@coreleaf/admin-ui`, that the admin and plugins import. The shadcn/ui code is copied into its source and owned by the project; Radix gives accessibility (focus, keyboard, ARIA).
- Styling is based on CSS custom properties (tokens) with a neutral prefix: `--cms-color-*`, `--cms-space-*`, `--cms-radius-*`, `--cms-font-*`, `--cms-shadow-*`. Light and dark themes are two sets of token values.
- Tailwind is a build tool of `@coreleaf/admin-ui` only. Its classes are an implementation detail, not public API. The package ships a compiled stylesheet with every class its components use.
- Plugins use `@coreleaf/admin-ui` components and the tokens. When they need their own CSS, they write it against the tokens. They never use Tailwind classes. The plugin guide (phase 4) will say so.
- Reordering (items of a `multiple` group, pages in the tree) uses move up and move down buttons, which work with the keyboard and screen readers. Drag and drop is not added for now.
- The admin itself uses only `@coreleaf/admin-ui` for UI, so the components plugins get are the ones the core relies on.

## Consequences

- Plugin pages look like the admin and follow theme changes, because they read the same tokens.
- Changing a token value restyles the admin and plugins; renaming or removing a token is a breaking change of `@coreleaf/admin-ui`.
- The props of the components become a public contract once plugins use them (phase 4), versioned with Changesets.
- How a plugin's code gets React and `@coreleaf/admin-ui` from the host (a single copy shared at runtime) is decided with plugin loading in phase 4.

## Amendment (2026-12-20, phase 4): a plugin's own styles without a stylesheet

The first plugin pages (the forms plugin's) need controls `@coreleaf/admin-ui` does not have yet: a select, a text area, a checkbox and a table. A plugin cannot ship an admin stylesheet (ADR 0037 declares modules only), and the admin's CSP is `style-src 'self'` with a nonce.

- **A plugin styles its own elements against the tokens with React's `style` property:** `var(--cms-color-border)`, `var(--cms-radius-md)`… React sets it through the CSSOM, which the CSP allows (it refuses `style` attributes in markup, never the CSSOM); the forms plugin's Playwright tests check there is no violation. No Tailwind class, as decided.
- **The components stay in `@coreleaf/admin-ui` for what it has** (buttons, inputs, labels, dialogs, move buttons) and its translations and formats.
- Select, text area, checkbox and table components in `@coreleaf/admin-ui` would save each plugin the same styles, but every export of the package is in the admin's boot through its import map facade (ADR 0037), which has 8 bytes left: noted as future work with the boot's review, not done in this step.

## Amendment (2026-12-21, the admin's redesign): the new tokens, light and dark

- **Each color token is `light-dark(<light>, <dark>)`**, chosen by `color-scheme`: the system's theme by default, or the one fixed by `data-theme="light"` or `"dark"` on `<html>`. The `@media (prefers-color-scheme: dark)` block is gone.
- **New tokens:** `surface-raised`, `border-strong`, `text`, `text-secondary`, `text-disabled`, `accent`, `accent-hover`, `accent-foreground`, `link`, `focus-ring`, and a text and a subtle background for `success`, `warning`, `danger` and `info`; the type sizes `--cms-text-*` (13 to 28 px), the 4 px spacing scale `--cms-space-*`, and `--cms-radius-control` (6 px) and `--cms-radius-card` (8 px).
- **Today's names stay**, as aliases of the new tokens (`foreground` of `text`, `muted-foreground` of `text-secondary`, `ring` of `focus-ring`, `primary` of `accent`, `primary-foreground` of `accent-foreground`), or with their meaning (`background`, `surface`, `muted`, `border`, `danger`, `danger-foreground`, `overlay`): a plugin built before follows the new palette and both themes without being rebuilt.
- **`danger` is also a text** (the admin writes its errors in it): in the dark theme it is light, with a dark text on its button.
- **The accent is the purple of CoreLeaf's logo** (`brand/`: `#353583` on light, `#7C78E8` on dark; amended 2026-12-28, it was the first logo's blue), each use at a tone that passes AA. On dark, white reads at 3.68:1 on `#7C78E8`, so the button's text is dark there, as danger's is. `scripts/check-admin-colors.ts` checks every pair:

  | Theme | Use                                      | Colors                 | Contrast |
  | ----- | ---------------------------------------- | ---------------------- | -------- |
  | light | white on the accent (the primary button) | `#ffffff` on `#353583` | 10.56:1  |
  | light | white on the accent's hover              | `#ffffff` on `#2a2a6e` | 12.69:1  |
  | light | a link on the background                 | `#353583` on `#f7f8fa` | 9.94:1   |
  | light | the focus ring on the background (3:1)   | `#5b55c4` on `#f7f8fa` | 5.58:1   |
  | dark  | dark text on the accent                  | `#0f141a` on `#7c78e8` | 5.03:1   |
  | dark  | dark text on the accent's hover          | `#0f141a` on `#928eee` | 6.45:1   |
  | dark  | a link on the background                 | `#9d99ee` on `#0f141a` | 7.24:1   |
  | dark  | a link on a raised surface               | `#9d99ee` on `#1d242e` | 6.12:1   |
  | dark  | the focus ring on a raised surface (3:1) | `#7c78e8` on `#1d242e` | 4.25:1   |
- **`scripts/check-admin-colors.ts` checks every pair** of `CONTRAST_PAIRS`, in both themes (4.5:1 for text, 3:1 for the focus ring and the borders of controls), and warns of a literal color in a bundled plugin's admin code.

## Amendment (2026-12-21, the admin's redesign): the patterns, as public components

The owner allowed additions to `@coreleaf/admin-ui`; an exported component is a public contract from its first release, so each one has minimal props, no Radix type in them, and a documented behavior.

- **`Table`** (`TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`): native table elements in a card that scrolls sideways; headings are `scope="col"`; `numeric` aligns a column to the end with tabular figures.
- **`Badge`**: a text with a `tone` (`neutral` by default, for roles; `success`, `warning`, `danger`, `info` for states) and an optional icon hidden from assistive technology. A state is never a color alone.
- **`RowActions`**: the "…" menu at the end of a row, named after it. Its actions come as data (`label`, `onSelect`, `danger`, `disabled`); the dangerous ones go last, red, after a separator. `onSelect` runs once the menu has closed and focused its button again, so a dialog it opens gives the focus back there.
- **`ConfirmDialog`**: an `alertdialog` with Cancel (focused when it opens) and the action, `danger` by default; while the promise `onConfirm` returns is pending, both buttons are disabled.
- **`Sheet`**: a modal side panel with a title, a body that scrolls and a footer. A parent that wants to keep unsaved changes asks before passing `open={false}`.
- **`EmptyState`**: an icon, a sentence, a description and the primary action.
- **The focus:** Radix's dialog gives the focus back to its own trigger, and these open from a menu or a row: `Sheet` and `ConfirmDialog` keep the element that had the focus when they opened and focus it again (`return-focus.ts`, internal).
- **Not in the boot:** the amendment of 2026-12-20 assumed every export of the package weighs on the admin's boot. It does not: the admin's boot carries what the admin imports, and the import map's facade for plugins is a chunk of its own, loaded with a plugin's first module. It grew from 754 to 2,765 bytes gzip; the boot did not change. Moving the forms plugin's own table and badges to these is left to the redesign of the listings, which uses them.
- **Tests:** static markup in `components.test.tsx`; in Playwright, a page of the e2e plugin `@e2e/reports` uses them as a plugin does (`plugin-admin.spec.ts`): the keyboard through the menu, the sheet and the confirmation, the focus back to the "…" button each time, the empty state, axe in both themes.

## Amendment (2026-12-21, the admin's redesign): plugins on the patterns, and the guide

- **The Forms plugin uses the patterns:** its Forms and Submissions pages take `Table`, `Badge`, `RowActions`, `EmptyState` and `ConfirmDialog` from this package. What a plugin cannot import (an icon library, Tailwind's `sr-only`) it draws or styles itself: its badges' icons are inline SVGs, and a visually-hidden style stands for `sr-only`.
- **The developer docs explain it:** the guide "Admin pages" (`apps/docs`, plugins) shows where a page is declared, what its code may import, the patterns, and the tokens a page styles against, by their current names, with the aliases that keep older pages right in both themes. Its samples are read from the Forms plugin's code.
