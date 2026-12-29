# @coreleaf/admin-ui

Components, design tokens and translations of the admin. The admin uses only this package for its UI, and plugins will use it for their admin pages (phase 4), the way WordPress plugins use `@wordpress/components`.

- **Components** ([ADR 0019](../../docs/adr/0019-admin-components-and-tokens.md)): shadcn/ui on Radix, with the code owned by this package. `Button`, `Input`, `Label`, `Card`, `Dialog`, `DropdownMenu` and `MoveButtons` (reordering without drag and drop). The patterns of lists (R-3 of the redesign): `Table` (with `TableHeader`, `TableBody`, `TableRow`, `TableHead` and `TableCell`, whose `numeric` aligns to the end), `Badge` (a text with a `tone` and an optional icon: never a color alone), `RowActions` (a row's "…" menu: actions as data, the `danger` ones last, after a separator), `ConfirmDialog` (Cancel focused, the action on the right), `Sheet` (a side panel to edit one item) and `EmptyState`. `Sheet` and `ConfirmDialog` give the focus back to what had it when they opened; a `danger` action's `onSelect` opens a `ConfirmDialog`.
- **Tokens**: CSS custom properties `--cms-color-*`, `--cms-text-*`, `--cms-space-*`, `--cms-radius-*`, `--cms-font-*` and `--cms-shadow-*`, in `@coreleaf/admin-ui/styles.css`. Each color is a `light-dark()` pair: the system's theme, or the one the admin's user chose (`data-theme` on `<html>`). The names of before the redesign stay, as aliases (ADR 0019). Plugins style their own elements with the tokens, never with Tailwind classes: Tailwind is a build tool of this package, and its classes are not public API.
- **Translations** ([ADR 0020](../../docs/adr/0020-admin-translations.md)): `registerMessages(namespace, { en, es })` returns typed messages; `useTranslate(messages)` gives a translator in the admin language set by `LocaleProvider`; `resolveAdminLocale` picks the language; `catalogProblems` checks a translation against the English catalog.

```tsx
import { Button, registerMessages, useTranslate } from "@coreleaf/admin-ui";

const messages = registerMessages("acme/forms", {
  en: { submit: "Send", sent: { one: "{count} form sent", other: "{count} forms sent" } },
  es: {
    submit: "Enviar",
    sent: { one: "{count} formulario enviado", other: "{count} formularios enviados" },
  },
});

function Submit() {
  const t = useTranslate(messages);
  return <Button type="submit">{t("submit")}</Button>;
}
```
