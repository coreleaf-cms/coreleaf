import { useLocale } from "@coreleaf/admin-ui";
import { useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { attrOfField, attrsOf, type EditorBlock, formValuesOf } from "../editor/plugin-blocks.ts";
import type { GeneratedForm } from "../form/use-generated-form.ts";
import { toFormValues, toRequestValues } from "../form/values.ts";
import { useIssueText } from "../issues.ts";
import { pluginApi } from "./api.ts";
import { PluginModule } from "./module.tsx";
import { pluginAdminQuery } from "./queries.ts";

/** The URL of the running plugin's editor for a block type, if it has one. */
export function useBlockEditor(type: string): string | undefined {
  const plugins = useQuery(pluginAdminQuery).data?.plugins ?? [];
  for (const plugin of plugins) {
    const url = plugin.blockEditors[type];
    if (url !== undefined) return url;
  }
  return undefined;
}

/**
 * A plugin's editor for its block (ADR 0037), on the same form as the
 * generated one: what it changes is checked the same way, and if it fails to
 * load or throws, `generic` takes its place with the values it left.
 */
export function PluginBlockEditor({
  url,
  block,
  form,
  generic,
}: {
  url: string;
  block: EditorBlock;
  form: GeneratedForm;
  generic: ReactNode;
}) {
  const locale = useLocale();
  const issueText = useIssueText();
  const api = useMemo(() => pluginApi(block.plugin.plugin), [block.plugin.plugin]);
  const values = useSelector(form.form.store, (state) => state.values);
  const attrs = useMemo(
    () => attrsOf(block.block, toRequestValues(form.fields, values)),
    [block, form.fields, values],
  );
  // A snapshot that compares by value: the store gives a new list on each read.
  const snapshot = useSyncExternalStore(form.errors.subscribe, () =>
    JSON.stringify(form.errors.paths().map((path) => [path, form.errors.field(path)])),
  );
  const issues = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const path of snapshot === "[]" ? [] : form.errors.paths()) {
      const [first, name] = path.split(".");
      const attr = first === "values" && name !== undefined ? attrOfField(name) : "";
      const messages = out[attr] ?? [];
      for (const issue of form.errors.field(path)) messages.push(issueText(issue));
      out[attr] = messages;
    }
    return out;
  }, [snapshot, form, issueText]);
  const onChange = (next: Record<string, unknown>) => {
    const formValues = toFormValues(form.fields, formValuesOf(block.block, next));
    for (const field of form.fields) {
      form.form.setFieldValue(field.name, formValues[field.name]);
      form.errors.clearWithin(`values.${field.name}`);
    }
  };
  return (
    <PluginModule
      url={url}
      props={{
        plugin: block.plugin.plugin,
        api,
        locale,
        block: block.type,
        attrs,
        onChange,
        issues,
      }}
      fallback={generic}
      failed={generic}
    />
  );
}
