import { Input, Label, type Translate, useTranslate } from "@coreleaf/admin-ui";
import { type Collection, FRONT_PAGE_INDEX, MAX_PER_PAGE } from "@coreleaf/schema";
import { api } from "@coreleaf/sdk";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { cms } from "../client.ts";
import { entrySource, SourceChoice } from "../form/choices.tsx";
import type { coreMessages } from "../messages.ts";
import { collectionsQuery, entryQuery, systemStatusQuery } from "../queries.ts";
import { noticeMessages } from "./notice-messages.ts";

type T = Translate<(typeof coreMessages)["catalogs"]["en"]>;

/** The keys of the Reading section (ADR 0027). */
export const READING_KEYS = [
  "reading.frontPage",
  "reading.postsPage",
  "reading.perPage",
  "reading.discourageSearchEngines",
] as const;

export interface ReadingProps {
  values: Readonly<Record<string, unknown>>;
  set: (key: string) => (value: unknown) => void;
  locked: (key: string) => boolean;
  errors: (key: string) => string[];
  t: T;
}

const CHECK = "flex items-center gap-2 text-sm";

/**
 * Settings → Reading (phase 3 task 7): what the front page shows, the posts
 * page, entries per listing page and "Discourage search engines". A posts
 * page set while the front page shows the posts is kept, read-only: it is
 * used again when a static page comes back.
 */
export function ReadingSettings({ values, set, locked, errors, t }: ReadingProps) {
  const id = useId();
  const front = values["reading.frontPage"];
  const postsPage = values["reading.postsPage"];
  const perPage = values["reading.perPage"];
  const showsPosts = front === FRONT_PAGE_INDEX;
  // The collections whose entries can be the front page (ADR 0046): no slug is named.
  const collections = useQuery(collectionsQuery);
  const choices = (collections.data?.items ?? [])
    .filter((item) => item.served && item.definition.frontPage === true)
    .map((item) => item.definition);
  const frontLocked = locked("reading.frontPage");
  const postsLocked = locked("reading.postsPage");
  const [perPageText, setPerPageText] = useState(String(perPage ?? ""));
  const lockedNote = t("settings.locked");
  // `/` shows nothing (ADR 0046): said here too, where it is fixed.
  const tn = useTranslate(noticeMessages);
  const status = useQuery(systemStatusQuery);
  const missing = status.data?.notices.some((notice) => notice.code === "front_page_missing");

  return (
    <>
      {missing === true && (
        <p role="status" className="rounded-md border border-border p-3 text-sm font-medium">
          {tn("reading.frontPageMissing")}
        </p>
      )}
      <fieldset
        className="flex flex-col gap-2"
        aria-describedby={frontLocked ? `${id}-front-locked` : undefined}
      >
        <legend className="mb-1 text-sm font-medium">{t("settings.frontPage")}</legend>
        <label className={CHECK}>
          <input
            type="radio"
            name="reading.frontPage"
            checked={showsPosts}
            disabled={frontLocked}
            onChange={() => set("reading.frontPage")(FRONT_PAGE_INDEX)}
          />
          {t("settings.frontPagePosts")}
        </label>
        <label className={CHECK}>
          <input
            type="radio"
            name="reading.frontPage"
            checked={!showsPosts}
            disabled={frontLocked}
            onChange={() => set("reading.frontPage")("")}
          />
          {t("settings.frontPageStatic")}
        </label>
        {frontLocked && (
          <p id={`${id}-front-locked`} className="text-xs text-muted-foreground">
            {lockedNote}
          </p>
        )}
        {errors("reading.frontPage").map((message) => (
          <p key={message} className="text-sm text-danger">
            {message}
          </p>
        ))}
      </fieldset>
      {collections.isSuccess && choices.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("settings.frontPageNone")}</p>
      )}
      {!showsPosts && (
        <PagePicker
          id={`${id}-front`}
          label={t("settings.frontPageChoice")}
          value={typeof front === "string" && front !== "" ? front : null}
          onChange={set("reading.frontPage")}
          disabled={frontLocked}
          notes={frontLocked ? [lockedNote] : []}
          unpublished={t("settings.frontPageUnpublished")}
          errors={[]}
          choices={choices}
          t={t}
        />
      )}
      <PagePicker
        id={`${id}-posts`}
        label={t("settings.postsPage")}
        value={typeof postsPage === "string" ? postsPage : null}
        onChange={(value) => set("reading.postsPage")(value === "" ? null : value)}
        disabled={showsPosts || postsLocked}
        notes={[
          ...(showsPosts ? [t("settings.postsPageUnused")] : [t("settings.postsPageHelp")]),
          ...(postsLocked ? [lockedNote] : []),
        ]}
        unpublished={t("settings.postsPageUnpublished")}
        errors={errors("reading.postsPage")}
        choices={choices}
        t={t}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-per-page`}>{t("settings.perPage")}</Label>
        <Input
          id={`${id}-per-page`}
          name="reading.perPage"
          type="number"
          min={1}
          max={MAX_PER_PAGE}
          step={1}
          className="w-32"
          value={perPageText}
          disabled={locked("reading.perPage")}
          aria-describedby={`${id}-per-page-notes`}
          {...(errors("reading.perPage").length > 0 && { "aria-invalid": true as const })}
          onChange={(e) => {
            setPerPageText(e.target.value);
            set("reading.perPage")(e.target.value === "" ? null : Number(e.target.value));
          }}
        />
        <p id={`${id}-per-page-notes`} className="text-xs text-muted-foreground">
          {[
            t("settings.perPageHelp", { max: MAX_PER_PAGE }),
            ...(locked("reading.perPage") ? [lockedNote] : []),
          ].join(" ")}
        </p>
        {errors("reading.perPage").map((message) => (
          <p key={message} className="text-sm text-danger">
            {message}
          </p>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <label className={CHECK}>
          <input
            type="checkbox"
            name="reading.discourageSearchEngines"
            checked={values["reading.discourageSearchEngines"] === true}
            disabled={locked("reading.discourageSearchEngines")}
            aria-describedby={`${id}-discourage-notes`}
            onChange={(e) => set("reading.discourageSearchEngines")(e.target.checked)}
          />
          {t("settings.discourage")}
        </label>
        <p id={`${id}-discourage-notes`} className="text-xs text-muted-foreground">
          {[
            t("settings.discourageHelp"),
            ...(locked("reading.discourageSearchEngines") ? [lockedNote] : []),
          ].join(" ")}
        </p>
      </div>
    </>
  );
}

/**
 * The collection of a chosen entry, among those that can be the front page:
 * the first that has it. `null` while unknown or when none has it.
 */
async function collectionOf(id: string, choices: readonly Collection[]): Promise<string | null> {
  for (const { slug } of choices) {
    const found = await cms
      .request(api.entries.get, { params: { collection: slug, id } })
      .then(() => true)
      .catch(() => false);
    if (found) return slug;
  }
  return null;
}

/**
 * An entry of a collection that can be the front page (ADR 0046): search,
 * none in the trash; a draft is pointed out. With several such collections,
 * a content type is chosen first.
 */
function PagePicker({
  id,
  label,
  value,
  onChange,
  disabled,
  notes,
  unpublished,
  errors,
  choices,
  t,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (value: unknown) => void;
  disabled: boolean;
  notes: readonly string[];
  /** What the site does while the chosen page is a draft or in the trash. */
  unpublished: string;
  errors: readonly string[];
  choices: readonly Collection[];
  t: T;
}) {
  const slugs = choices.map((choice) => choice.slug);
  const owner = useQuery({
    queryKey: ["reading", "collectionOf", value, ...slugs],
    queryFn: () => collectionOf(value ?? "", choices),
    enabled: value !== null && choices.length > 1,
  });
  const [picked, setPicked] = useState<string | null>(null);
  const collection =
    picked ?? (choices.length === 1 ? (slugs[0] ?? null) : (owner.data ?? slugs[0] ?? null));
  const definition = choices.find((choice) => choice.slug === collection);
  const source = entrySource(collection ?? "", definition);
  const chosen = useQuery({
    ...entryQuery(collection ?? "", value ?? ""),
    enabled: value !== null && collection !== null,
  });
  const draft =
    value !== null &&
    chosen.data !== undefined &&
    (chosen.data.status !== "published" || chosen.data.deletedAt !== null);
  const described = [
    ...(notes.length > 0 ? [`${id}-notes`] : []),
    ...(draft ? [`${id}-draft`] : []),
  ].join(" ");
  return (
    <div className="flex flex-col gap-2">
      {choices.length > 1 && (
        <>
          <Label htmlFor={`${id}-type`}>{t("settings.frontPageType")}</Label>
          <select
            id={`${id}-type`}
            className="w-fit rounded-md border border-input bg-background px-2 py-1 text-sm"
            value={collection ?? ""}
            disabled={disabled}
            onChange={(e) => {
              setPicked(e.target.value);
              onChange("");
            }}
          >
            {choices.map((choice) => (
              <option key={choice.slug} value={choice.slug}>
                {choice.labels.plural}
              </option>
            ))}
          </select>
        </>
      )}
      <Label htmlFor={id}>{label}</Label>
      <SourceChoice
        id={id}
        label={label}
        value={value ?? ""}
        multiple={false}
        onChange={(next) => onChange(next ?? "")}
        onBlur={() => {}}
        describedBy={described === "" ? undefined : described}
        invalid={errors.length > 0}
        disabled={disabled || collection === null}
        source={source}
      />
      {notes.length > 0 && (
        <p id={`${id}-notes`} className="text-xs text-muted-foreground">
          {notes.join(" ")}
        </p>
      )}
      {draft && (
        <p id={`${id}-draft`} role="status" className="text-sm font-medium">
          {unpublished}
        </p>
      )}
      {errors.map((message) => (
        <p key={message} className="text-sm text-danger">
          {message}
        </p>
      ))}
    </div>
  );
}
