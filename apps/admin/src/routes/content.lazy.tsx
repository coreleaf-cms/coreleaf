import { Button, useTranslate } from "@coreleaf/admin-ui";
import { CollectionSchema, type Singleton, SingletonSchema, type Values } from "@coreleaf/schema";
import { api } from "@coreleaf/sdk";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { cms } from "../client.ts";
import { useGeneratedForm } from "../form/use-generated-form.ts";
import { coreMessages } from "../messages.ts";
import {
  collectionQuery,
  entryQuery,
  singletonDefinitionQuery,
  singletonQuery,
} from "../queries.ts";
import { EntriesList } from "./entries-list.tsx";
import { EntryEditor } from "./entry-editor.tsx";
import { FormScreen } from "./form-screen.tsx";

const session = getRouteApi("/session");

const newRoute = getRouteApi("/session/content/$collection/new");
const editRoute = getRouteApi("/session/content/$collection/$id");

function NewEntry() {
  const { collection } = newRoute.useParams();
  const definition = useSuspenseQuery(collectionQuery(collection)).data;
  return <EntryEditor key="new" definition={CollectionSchema.parse(definition)} entry={null} />;
}

function EditEntry() {
  const { collection, id } = editRoute.useParams();
  const definition = useSuspenseQuery(collectionQuery(collection)).data;
  const entry = useSuspenseQuery(entryQuery(collection, id)).data;
  // A different entry is a different form; a save of this one is not.
  return <EntryEditor key={id} definition={CollectionSchema.parse(definition)} entry={entry} />;
}

const singletonRoute = getRouteApi("/session/singletons/$singleton");

function SingletonScreen() {
  const { singleton: slug } = singletonRoute.useParams();
  const definition = SingletonSchema.parse(useSuspenseQuery(singletonDefinitionQuery(slug)).data);
  const data = useSuspenseQuery(singletonQuery(slug)).data;
  return (
    <SingletonEditor
      key={slug}
      definition={definition}
      values={data.values}
      invalid={data.invalid}
    />
  );
}

/** A singleton is always checked in publish mode, like the server does. */
function SingletonEditor({
  definition,
  values,
  invalid,
}: {
  definition: Singleton;
  values: Values;
  invalid: boolean;
}) {
  const t = useTranslate(coreMessages);
  const { me } = session.useRouteContext();
  const queryClient = useQueryClient();
  const form = useGeneratedForm(definition.fields, values);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const canEdit = me.capabilities.includes("singletons:edit");

  async function save() {
    setBusy(true);
    setSaved(false);
    const ok = await form.submit("publish", async (next) => {
      const updated = await cms.request(api.singletons.update, {
        params: { slug: definition.slug },
        body: { values: next },
      });
      queryClient.setQueryData(singletonQuery(definition.slug).queryKey, updated);
      form.reset(updated.values);
    });
    setBusy(false);
    setSaved(ok);
  }

  return (
    <FormScreen
      form={form}
      title={definition.label}
      notice={!canEdit ? t("entry.readOnly") : invalid ? t("entry.invalid") : undefined}
      saved={saved}
      actions={
        canEdit && (
          <Button type="button" disabled={busy} onClick={() => void save()}>
            {busy ? t("entry.saving") : t("singleton.save")}
          </Button>
        )
      }
    />
  );
}

export const NewEntryRoute = createLazyRoute("/session/content/$collection/new")({
  component: NewEntry,
});
export const EditEntryRoute = createLazyRoute("/session/content/$collection/$id")({
  component: EditEntry,
});
export const SingletonRoute = createLazyRoute("/session/singletons/$singleton")({
  component: SingletonScreen,
});
export const EntriesListRoute = createLazyRoute("/session/content/$collection")({
  component: EntriesList,
});
