import { Button, useTranslate } from "@coreleaf/admin-ui";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, Link } from "@tanstack/react-router";
import { coreMessages } from "../messages.ts";
import {
  collectionsQuery,
  configStatusQuery,
  DEFINITION_KINDS,
  type DefinitionKind,
  singletonsQuery,
  taxonomiesQuery,
} from "../queries.ts";
import { definitionMessages } from "../settings/definition-messages.ts";

const session = getRouteApi("/session");

interface Listed {
  slug: string;
  name: string;
  source: "code" | "runtime" | "plugin";
  owner: string | null;
}

/**
 * The content model (phase 2 task 9, D2): collections, singletons and
 * taxonomies, those defined in code, those created here and those of
 * plugins (ADR 0044).
 */
function Structure() {
  const t = useTranslate(coreMessages);
  const td = useTranslate(definitionMessages);
  const collections = useSuspenseQuery(collectionsQuery).data.items;
  const singletons = useSuspenseQuery(singletonsQuery).data.items;
  const taxonomies = useSuspenseQuery(taxonomiesQuery).data.items;
  const lists: Record<DefinitionKind, Listed[]> = {
    collections: collections.map(({ definition, source, owner }) => ({
      slug: definition.slug,
      name: definition.labels.plural,
      source,
      owner,
    })),
    singletons: singletons.map(({ definition, source, owner }) => ({
      slug: definition.slug,
      name: definition.label,
      source,
      owner,
    })),
    taxonomies: taxonomies.map(({ definition, source, owner }) => ({
      slug: definition.slug,
      name: definition.labels.plural,
      source,
      owner,
    })),
  };

  return (
    <section className="flex max-w-3xl flex-col gap-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{t("structure.title")}</h1>
        <p className="text-muted-foreground">{t("structure.subtitle")}</p>
      </header>
      <Drift />
      {DEFINITION_KINDS.map((kind) => (
        <section key={kind} aria-labelledby={`structure-${kind}`} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id={`structure-${kind}`} className="text-lg font-semibold">
              {t(`structure.${kind}`)}
            </h2>
            <Button asChild size="sm" variant="secondary">
              <Link to="/structure/$kind/new" params={{ kind }}>
                {t(`structure.new.${kind}`)}
              </Link>
            </Button>
          </div>
          {lists[kind].length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("structure.none")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              {lists[kind].map((item) => (
                <li key={item.slug} className="flex items-center justify-between gap-3 px-3 py-2">
                  <Link
                    to="/structure/$kind/$slug"
                    params={{ kind, slug: item.slug }}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {item.name}
                  </Link>
                  <span className="flex items-center gap-3 text-sm text-muted-foreground">
                    <code>{item.slug}</code>
                    <span className="rounded border border-border px-1.5 py-0.5 text-xs">
                      {item.source === "plugin"
                        ? td("structure.sourcePlugin", { plugin: item.owner ?? "" })
                        : item.source === "code"
                          ? t("structure.sourceCode")
                          : t("structure.sourceRuntime")}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </section>
  );
}

/** The structure differs from the config files: where to export or import (D7 of phase 2 task 10). */
function Drift() {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const manages = me.capabilities.includes("config:manage");
  const status = useQuery({ ...configStatusQuery, enabled: manages }).data;
  if (!manages || status?.drift !== true) return null;
  return (
    <p className="rounded-md border border-border bg-muted p-3 text-sm">
      ⚠ {t("structure.drift")}{" "}
      <Link
        to="/settings/$section"
        params={{ section: "config" }}
        className="font-medium underline underline-offset-2"
      >
        {t("structure.driftLink")}
      </Link>
    </p>
  );
}

export const StructureRoute = createLazyRoute("/session/structure")({ component: Structure });
