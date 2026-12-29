import { Label } from "@coreleaf/admin-ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { entrySource, SourceChoice } from "../form/choices.tsx";
import { collectionsQuery } from "../queries.ts";

/**
 * A page to make the front page (ADR 0046): an entry of a served collection
 * with `frontPage`, other than those that go with the plugin being
 * deactivated. With several such collections, a content type comes first.
 */
export function FrontPageChoice(props: {
  id: string;
  label: string;
  typeLabel: string;
  /** The collections that stop being served: not offered. */
  leaving: readonly string[];
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
}) {
  const collections = useQuery(collectionsQuery);
  const choices = (collections.data?.items ?? [])
    .filter(
      (item) =>
        item.served &&
        item.definition.frontPage === true &&
        !props.leaving.includes(item.definition.slug),
    )
    .map((item) => item.definition);
  const [picked, setPicked] = useState<string | null>(null);
  const collection = picked ?? choices[0]?.slug ?? null;
  if (collection === null) return null;
  const definition = choices.find((choice) => choice.slug === collection);
  return (
    <div className="flex flex-col gap-2">
      {choices.length > 1 && (
        <>
          <Label htmlFor={`${props.id}-type`}>{props.typeLabel}</Label>
          <select
            id={`${props.id}-type`}
            className="w-fit rounded-md border border-input bg-background px-2 py-1 text-sm"
            value={collection}
            disabled={props.disabled}
            onChange={(event) => {
              setPicked(event.target.value);
              props.onChange(null);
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
      <Label htmlFor={props.id}>{props.label}</Label>
      <SourceChoice
        id={props.id}
        label={props.label}
        value={props.value ?? ""}
        multiple={false}
        onChange={(next) => props.onChange(typeof next === "string" && next !== "" ? next : null)}
        onBlur={() => {}}
        describedBy={undefined}
        invalid={false}
        disabled={props.disabled}
        source={entrySource(collection, definition)}
      />
    </div>
  );
}
