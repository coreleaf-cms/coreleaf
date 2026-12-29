// Choosing the entry a form sends to once sent: never a free URL (an open
// redirect). The entries come from the core's REST API, which this page may
// call with the administrator's session (ADR 0037).
import { Button, useTranslate } from "@coreleaf/admin-ui";
import { useEffect, useId, useState } from "react";
import { texts } from "./texts.ts";
import { SelectField, styles, TextField } from "./ui.tsx";

interface Collection {
  readonly slug: string;
  readonly plural: string;
  readonly titleField: string | undefined;
}

interface Entry {
  readonly id: string;
  readonly title: string;
  readonly path: string;
}

async function read(path: string): Promise<unknown> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}

const items = (body: unknown): Record<string, unknown>[] =>
  typeof body === "object" && body !== null && Array.isArray((body as { items?: unknown }).items)
    ? (body as { items: Record<string, unknown>[] }).items
    : [];

/** The collections whose entries have a page. */
async function collections(): Promise<Collection[]> {
  return items(await read("/api/schema/collections?limit=100")).flatMap((item) => {
    const definition = item["definition"] as
      | {
          slug: string;
          routing?: unknown;
          labels: { plural: string };
          slugSource?: string;
        }
      | undefined;
    return definition === undefined || definition.routing === false
      ? []
      : [
          {
            slug: definition.slug,
            plural: definition.labels.plural,
            titleField: definition.slugSource,
          },
        ];
  });
}

async function published(collection: Collection, search: string): Promise<Entry[]> {
  const query = new URLSearchParams({
    status: "published",
    trashed: "exclude",
    limit: "20",
    orderBy: "updatedAt",
    direction: "desc",
    ...(search !== "" && { q: search }),
  });
  const body = await read(`/api/collections/${collection.slug}/entries?${query}`);
  return items(body).flatMap((entry) => {
    const route = entry["route"] as { path: string } | null;
    if (route === null) return [];
    const values = (entry["values"] ?? {}) as Record<string, unknown>;
    const title = collection.titleField === undefined ? undefined : values[collection.titleField];
    return [
      {
        id: String(entry["id"]),
        title: typeof title === "string" && title !== "" ? title : String(entry["slug"]),
        path: route.path,
      },
    ];
  });
}

export function SuccessPage({
  entry,
  path,
  onChange,
}: {
  /** The chosen entry's id. */
  readonly entry: string | null;
  /** Its public path as the server resolved it: null when unpublished; undefined when unknown. */
  readonly path: string | null | undefined;
  readonly onChange: (entry: string | null) => void;
}) {
  const t = useTranslate(texts);
  const base = useId();
  const [list, setList] = useState<Collection[]>([]);
  const [collection, setCollection] = useState("");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Entry[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [picked, setPicked] = useState<Entry | null>(null);

  useEffect(() => {
    collections().then(setList, () => setList([]));
  }, []);
  // One request when the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const current = list.find((c) => c.slug === collection) ?? list[0];
  useEffect(() => {
    if (current === undefined) return;
    let live = true;
    published(current, search).then(
      (entries) => live && setFound(entries),
      () => live && setFound([]),
    );
    return () => {
      live = false;
    };
  }, [current, search]);

  const now =
    entry === null
      ? t("editor.successNone")
      : picked?.id === entry
        ? t("editor.successNow", { path: picked.path })
        : path === null
          ? t("editor.successUnpublished")
          : path === undefined
            ? null
            : t("editor.successNow", { path });

  return (
    <fieldset style={{ ...styles.stack, border: 0, padding: 0, margin: 0 }}>
      <legend style={{ fontWeight: 600, fontSize: "0.875rem" }}>{t("editor.successPage")}</legend>
      <p style={styles.muted}>{t("editor.successPageHelp")}</p>
      {now !== null && <p>{now}</p>}
      {entry !== null && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setPicked(null);
              onChange(null);
            }}
          >
            {t("editor.successRemove")}
          </Button>
        </div>
      )}
      <div style={{ ...styles.row, alignItems: "flex-end" }}>
        <SelectField
          id={`${base}-collection`}
          label={t("editor.collection")}
          value={current?.slug ?? ""}
          options={list.map((c) => ({ value: c.slug, label: c.plural }))}
          onChange={(slug) => {
            setCollection(slug);
            setChosen("");
          }}
        />
        <TextField
          id={`${base}-search`}
          type="search"
          label={t("editor.search")}
          value={typed}
          onChange={setTyped}
        />
      </div>
      {found !== null && found.length === 0 ? (
        <p style={styles.muted}>{t("editor.noEntries")}</p>
      ) : (
        <div style={{ ...styles.row, alignItems: "flex-end" }}>
          <SelectField
            id={`${base}-entry`}
            label={t("editor.entry")}
            placeholder={t("editor.chooseEntry")}
            value={chosen}
            options={(found ?? []).map((e) => ({ value: e.id, label: `${e.title} (${e.path})` }))}
            onChange={setChosen}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={chosen === ""}
            onClick={() => {
              const next = found?.find((e) => e.id === chosen) ?? null;
              if (next === null) return;
              setPicked(next);
              onChange(next.id);
            }}
          >
            {t("editor.useEntry")}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
