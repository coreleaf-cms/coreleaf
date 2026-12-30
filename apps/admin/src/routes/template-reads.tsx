// "This page also shows…" (0.6.1): what the template of the entry's page
// reads besides the entry, and a notice when it never shows the entry's text.
// Both come from the theme's data blocks and variables, so nothing here
// needs configuring; the server only warns when it is sure.
import { useTranslate } from "@coreleaf/admin-ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { coreMessages } from "../messages.ts";
import { templateReadsQuery } from "../queries.ts";

/** The links, between the title and the body: nothing while loading, or when there is nothing to link. */
interface Props {
  collection: string;
  id: string;
  /** The entry's saved template, `null` for the default. */
  template: string | null;
}

export function AlsoShows({ collection, id, template }: Props) {
  const t = useTranslate(coreMessages);
  const { data } = useQuery(templateReadsQuery(collection, id, template));
  if (data === undefined) return null;
  const links = [
    ...data.singletons.map((item) => (
      <Link
        key={`singleton:${item.slug}`}
        to="/singletons/$singleton"
        params={{ singleton: item.slug }}
        className="underline underline-offset-2"
      >
        {item.label}
      </Link>
    )),
    ...data.collections.map((item) => (
      <Link
        key={`collection:${item.slug}`}
        to="/content/$collection"
        params={{ collection: item.slug }}
        className="underline underline-offset-2"
      >
        {item.label}
      </Link>
    )),
  ];
  if (links.length === 0) return null;
  return (
    <nav
      aria-label={t("entry.alsoShows")}
      className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm"
    >
      <p className="font-medium">{t("entry.alsoShows")}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {links.map((link) => (
          <li key={link.key}>{link}</li>
        ))}
      </ul>
      <p className="text-muted-foreground">{t("entry.alsoShowsHint")}</p>
    </nav>
  );
}

/** Above the body field, only when the server is sure its template never shows it. */
export function TextHidden({ collection, id, template }: Props) {
  const t = useTranslate(coreMessages);
  const { data } = useQuery(templateReadsQuery(collection, id, template));
  if (data?.showsText !== false) return null;
  return (
    <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm">
      {t("entry.textHidden")}
    </p>
  );
}
