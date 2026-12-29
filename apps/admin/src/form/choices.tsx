import { Button, Input, useTranslate } from "@coreleaf/admin-ui";
import { type Collection, resolveSlugSource } from "@coreleaf/schema";
import { ApiError, api } from "@coreleaf/sdk";
import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { entryLabel } from "./entry-label.ts";

export interface Option {
  value: string;
  label: string;
}

/** Where a reference field finds what it can point to. */
export interface OptionSource {
  key: readonly unknown[];
  /** Whether `page` takes a search text (entries, with `q`). */
  searchable: boolean;
  page(offset: number, search: string): Promise<{ options: Option[]; total: number }>;
  /** The option of a value, or `null` when it no longer exists (or is in the trash). */
  lookup(value: string): Promise<Option | null>;
}

const PAGE = 100;

const notFound = (error: unknown) => error instanceof ApiError && error.status === 404;

/** Entries of a collection, named by their `slugSource` field when it is text, else their slug. */
export function entrySource(collection: string, definition: Collection | undefined): OptionSource {
  const option = (entry: {
    id: string;
    slug: string;
    values: Record<string, unknown>;
  }): Option => ({
    value: entry.id,
    label: entryLabel(definition, entry),
  });
  return {
    // The labels change when the definition arrives: a key without it would keep the slugs.
    key: [
      "choices",
      "entries",
      collection,
      definition === undefined ? "loading" : (resolveSlugSource(definition) ?? "slug"),
    ],
    searchable: true,
    async page(offset, search) {
      const page = await cms.request(api.entries.list, {
        params: { collection },
        query: {
          limit: PAGE,
          offset,
          trashed: "exclude",
          orderBy: "updatedAt",
          direction: "desc",
          ...(search !== "" && { q: search }),
        },
      });
      return { options: page.items.map(option), total: page.total };
    },
    async lookup(id) {
      try {
        const entry = await cms.request(api.entries.get, { params: { collection, id } });
        return entry.deletedAt === null ? option(entry) : null;
      } catch (error) {
        if (notFound(error)) return null;
        throw error;
      }
    },
  };
}

/** The media library, newest first, named by file name; `accept` narrows the types shown. */
export function mediaSource(accept: readonly string[]): OptionSource {
  // The server filters (`image/*` is the family `image/`), so pages and totals are right.
  const mime = accept.map((type) => (type.endsWith("/*") ? type.slice(0, -1) : type)).join(",");
  return {
    key: ["choices", "media", ...accept],
    searchable: false,
    async page(offset) {
      const page = await cms.request(api.media.list, {
        query: { limit: PAGE, offset, ...(mime !== "" && { mime }) },
      });
      return {
        options: page.items.map((item) => ({ value: item.id, label: item.filename })),
        total: page.total,
      };
    },
    async lookup(id) {
      try {
        const item = await cms.request(api.media.get, { params: { id } });
        return { value: item.id, label: item.filename };
      } catch (error) {
        if (notFound(error)) return null;
        throw error;
      }
    },
  };
}

/** The terms of a taxonomy, named by their name. */
export function termSource(taxonomy: string): OptionSource {
  return {
    key: ["choices", "terms", taxonomy],
    searchable: false,
    async page(offset) {
      const page = await cms.request(api.terms.list, {
        params: { taxonomy },
        query: { limit: PAGE, offset },
      });
      return {
        options: page.items.map((term) => ({ value: term.id, label: term.name })),
        total: page.total,
      };
    },
    async lookup(id) {
      try {
        const term = await cms.request(api.terms.get, { params: { taxonomy, id } });
        return { value: term.id, label: term.name };
      } catch (error) {
        if (notFound(error)) return null;
        throw error;
      }
    },
  };
}

export interface ChoiceProps {
  id: string;
  value: unknown;
  multiple: boolean;
  onChange(value: unknown): void;
  onBlur(): void;
  describedBy?: string | undefined;
  invalid: boolean;
  label: string;
  /** Read-only: a locked setting, or one not in use. */
  disabled?: boolean | undefined;
}

/** Options loaded page by page from a source; values it does not list are looked up. */
export function SourceChoice({ source, ...props }: ChoiceProps & { source: OptionSource }) {
  const t = useTranslate(coreMessages);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  // One request when the typing stops, not one per key.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const pages = useInfiniteQuery({
    queryKey: [...source.key, "search", search],
    queryFn: ({ pageParam }) => source.page(pageParam, search),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.length * PAGE;
      return loaded < last.total ? loaded : undefined;
    },
    staleTime: 30_000,
  });
  const options = pages.data?.pages.flatMap((page) => page.options) ?? [];
  const listed = new Set(options.map((option) => option.value));
  const missing = valuesOf(props.value).filter((value) => !listed.has(value));
  const lookups = useQueries({
    queries: missing.map((value) => ({
      queryKey: [...source.key, "lookup", value],
      queryFn: () => source.lookup(value),
      staleTime: 30_000,
    })),
  });
  const known = new Map<string, string | null>();
  missing.forEach((value, i) => {
    const lookup = lookups[i];
    if (lookup?.data !== undefined) known.set(value, lookup.data?.label ?? null);
  });
  const choice = (
    <ChoiceInput
      {...props}
      options={options}
      extraLabel={(value) => known.get(value)}
      loading={pages.isPending}
      {...(pages.hasNextPage && { onMore: () => void pages.fetchNextPage() })}
    />
  );
  if (!source.searchable) return choice;
  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        value={typed}
        aria-label={t("form.search", { label: props.label })}
        disabled={props.disabled === true}
        placeholder={t("form.searchPlaceholder")}
        onChange={(e) => setTyped(e.target.value)}
      />
      {choice}
    </div>
  );
}

const valuesOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string" && value !== ""
      ? [value]
      : [];

/**
 * A single choice (a select) or a multiple one (chosen items with remove
 * buttons, and a select to add). A value that is not among the options is
 * kept and shown: with its label when it was found, else as "not available",
 * until the user removes it. Nothing is dropped in silence.
 */
export function ChoiceInput({
  id,
  value,
  multiple,
  onChange,
  onBlur,
  describedBy,
  invalid,
  label,
  options,
  extraLabel,
  loading = false,
  onMore,
  disabled = false,
}: ChoiceProps & {
  options: readonly Option[];
  /** The label of a value not among the options: `null` when it is not available, `undefined` while unknown. */
  extraLabel: (value: string) => string | null | undefined;
  loading?: boolean;
  onMore?: () => void;
}) {
  const t = useTranslate(coreMessages);
  const listed = new Map(options.map((option) => [option.value, option.label]));
  const labelOf = (item: string) => {
    const found = listed.get(item);
    if (found !== undefined) return found;
    const extra = extraLabel(item);
    if (extra === undefined) return t("form.loading");
    return extra ?? t("form.notAvailable", { value: item });
  };
  const unavailable = valuesOf(value).some(
    (item) => !listed.has(item) && extraLabel(item) === null,
  );
  const common = {
    disabled,
    ...(describedBy !== undefined && { "aria-describedby": describedBy }),
    ...(invalid && { "aria-invalid": true as const }),
  };
  const selectClass =
    "h-9 w-full rounded-md border border-border bg-surface px-3 text-sm aria-invalid:border-danger";

  const more = onMore !== undefined && (
    <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={onMore}>
      {t("form.showMore")}
    </Button>
  );
  const notice = unavailable && (
    <p className="text-xs text-muted-foreground">{t("form.notAvailableHelp")}</p>
  );

  if (!multiple) {
    const current = typeof value === "string" ? value : "";
    return (
      <div className="flex flex-col gap-1">
        <select
          id={id}
          className={selectClass}
          value={current}
          onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
          onBlur={onBlur}
          {...common}
        >
          <option value="">{loading ? t("form.loading") : t("form.none")}</option>
          {current !== "" && !listed.has(current) && (
            <option value={current}>{labelOf(current)}</option>
          )}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {notice}
        {more}
      </div>
    );
  }

  const chosen = valuesOf(value);
  const remaining = options.filter((option) => !chosen.includes(option.value));
  return (
    <div className="flex flex-col gap-2">
      {chosen.length > 0 && (
        <ul className="flex flex-col gap-1">
          {chosen.map((item) => (
            <li
              key={item}
              className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-1 text-sm"
            >
              <span>{labelOf(item)}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t("form.removeItem", { label: labelOf(item) })}
                disabled={disabled}
                onClick={() => onChange(chosen.filter((other) => other !== item))}
              >
                ×
              </Button>
            </li>
          ))}
        </ul>
      )}
      <select
        id={id}
        className={selectClass}
        value=""
        aria-label={`${label}: ${t("form.add")}`}
        onChange={(e) => {
          if (e.target.value !== "") onChange([...chosen, e.target.value]);
        }}
        onBlur={onBlur}
        {...common}
      >
        <option value="">{loading ? t("form.loading") : t("form.add")}</option>
        {remaining.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {notice}
      {more}
    </div>
  );
}
