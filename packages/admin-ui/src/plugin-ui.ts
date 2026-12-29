// What a plugin's admin modules receive (ADR 0037). Types only: the admin
// gives the values. A plugin's admin code runs in the admin's origin with the
// administrator's cookie: `api` is a convenience for its own routes, not a
// limit, and nothing here is a sandbox.
import type { ComponentType } from "react";

/** An error answer of the plugin's API: its status, and the body the server sent. */
export interface PluginApiError extends Error {
  readonly status: number;
  readonly body: unknown;
}

/** Calls the plugin's own routes, under `/api/plugins/<package name>`, as JSON. */
export interface PluginApiClient {
  request<T = unknown>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<T>;
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  put<T = unknown>(path: string, body?: unknown): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown): Promise<T>;
  delete<T = unknown>(path: string, body?: unknown): Promise<T>;
}

/** What every module of a plugin's admin code receives. */
export interface PluginUiProps {
  /** The plugin's package name. */
  readonly plugin: string;
  readonly api: PluginApiClient;
  /** The admin's language, e.g. `es`. */
  readonly locale: string;
}

/** A page, at `/admin/plugins/<package name>/<page>`: its module's default export. */
export interface PluginPageProps extends PluginUiProps {
  readonly page: string;
}
export type PluginPage = ComponentType<PluginPageProps>;

/**
 * The `entry.sidebar` slot: a panel beside an entry's form, read-only. `entry`
 * is the entry as the REST API gives it (`EntryResponse` of `@coreleaf/schema`),
 * or null while it is not saved yet.
 */
export interface PluginEntrySidebarProps<E = Readonly<Record<string, unknown>>>
  extends PluginUiProps {
  readonly collection: string;
  readonly entry: E | null;
}

/** The `dashboard` and `plugin.settings` slots: a panel with nothing but the common props. */
export type PluginPanelProps = PluginUiProps;

/**
 * A block's editor, in place of the generated form. `attrs` are the block's
 * attrs as stored; `onChange` gives them back whole. They are checked as the
 * generated form checks them, and `issues` are the messages, by attr name.
 * If the editor fails, the admin shows the generated form with what it has.
 */
export interface PluginBlockEditorProps extends PluginUiProps {
  /** The block's type, `<namespace>/<block>`. */
  readonly block: string;
  readonly attrs: Readonly<Record<string, unknown>>;
  onChange(attrs: Record<string, unknown>): void;
  readonly issues: Readonly<Record<string, readonly string[]>>;
}
