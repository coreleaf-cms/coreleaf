// The TanStack Form spike of phase 2, task 4 (see measure.ts). Two cases:
// `?case=fields` is a collection of 30 fields; `?case=rows` is a multiple group of
// 20 rows with a relation, a media field and a text.
import { useForm } from "@tanstack/react-form";
import {
  type ReactNode,
  StrictMode,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";

declare global {
  interface Window {
    /** Renders of each field's input, by field name. */
    renders: Record<string, number>;
  }
}
window.renders = {};
const counted = (name: string) => {
  window.renders[name] = (window.renders[name] ?? 0) + 1;
};

const FIELDS = Array.from({ length: 30 }, (_, i) => ({
  name: `f${i + 1}`,
  kind: i % 10 === 4 ? "select" : i % 10 === 7 ? "checkbox" : "text",
}));

function Fields() {
  const form = useForm({
    defaultValues: Object.fromEntries(
      FIELDS.map((f) => [f.name, f.kind === "checkbox" ? false : f.kind === "select" ? "a" : ""]),
    ) as Record<string, string | boolean>,
  });
  return (
    <form>
      {FIELDS.map(({ name, kind }) => (
        <form.Field key={name} name={name}>
          {(field) => {
            counted(name);
            const value = field.state.value;
            return (
              <p>
                <label htmlFor={name}>{name}</label>
                {kind === "checkbox" ? (
                  <input
                    id={name}
                    type="checkbox"
                    checked={value === true}
                    onChange={(e) => field.handleChange(e.target.checked)}
                  />
                ) : kind === "select" ? (
                  <select
                    id={name}
                    value={String(value)}
                    onChange={(e) => field.handleChange(e.target.value)}
                  >
                    <option value="a">A</option>
                    <option value="b">B</option>
                  </select>
                ) : (
                  <input
                    id={name}
                    value={String(value)}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                  />
                )}
              </p>
            );
          }}
        </form.Field>
      ))}
    </form>
  );
}

interface Row {
  /** Stable identity of the row: React's key, never sent to the server. */
  key: string;
  relation: string;
  media: string;
  text: string;
}

const initialRows = (): Row[] =>
  Array.from({ length: 20 }, (_, i) => ({
    key: `r${i + 1}`,
    relation: `entry-${(i % 5) + 1}`,
    media: `media-${(i % 7) + 1}`,
    text: `row ${i + 1}`,
  }));

let added = 0;

/**
 * Errors by stable path: a row of a multiple group is named by its key, not its
 * index (`rows.r4.text`), so moving rows moves nothing. Each field subscribes to
 * its own path only.
 */
function createErrorStore() {
  let errors: Record<string, string> = {};
  const listeners = new Set<() => void>();
  return {
    get: (path: string) => errors[path] ?? "",
    set(next: Record<string, string>) {
      errors = next;
      for (const listener of listeners) listener();
    },
    clear(path: string) {
      if (!(path in errors)) return;
      const { [path]: _, ...rest } = errors;
      errors = rest;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
type ErrorStore = ReturnType<typeof createErrorStore>;

function FieldError({ store, path }: { store: ErrorStore; path: string }) {
  const error = useSyncExternalStore(store.subscribe, () => store.get(path));
  return <span data-error>{error}</span>;
}

function Rows() {
  const form = useForm({ defaultValues: { rows: initialRows() } });
  const [errors] = useState(createErrorStore);
  return (
    <form>
      <form.Field name="rows" mode="array">
        {(rows) => (
          <RowList
            rows={rows.state.value}
            onMove={(from, to) => rows.moveValue(from, to)}
            onRemove={(index) => rows.removeValue(index)}
            onAdd={() => {
              added += 1;
              rows.pushValue({
                key: `n${added}`,
                relation: "entry-1",
                media: "media-1",
                text: `new ${added}`,
              });
            }}
            onMarkErrors={() =>
              // Errors on every other row, naming the row they belong to.
              errors.set(
                Object.fromEntries(
                  rows.state.value.flatMap((row, i) =>
                    i % 2 === 0 ? [[`rows.${row.key}.text`, `error ${row.key}`]] : [],
                  ),
                ),
              )
            }
            renderRow={(row, i) => (
              <>
                <form.Field name={`rows[${i}].relation`}>
                  {(field) => (
                    <select
                      aria-label={`relation ${row.key}`}
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={`entry-${n}`}>{`Entry ${n}`}</option>
                      ))}
                    </select>
                  )}
                </form.Field>
                <form.Field name={`rows[${i}].media`}>
                  {(field) => (
                    <select
                      aria-label={`media ${row.key}`}
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                        <option key={n} value={`media-${n}`}>{`Media ${n}`}</option>
                      ))}
                    </select>
                  )}
                </form.Field>
                <form.Field name={`rows[${i}].text`}>
                  {(field) => (
                    <span>
                      <input
                        aria-label={`text ${row.key}`}
                        value={field.state.value}
                        onChange={(e) => {
                          field.handleChange(e.target.value);
                          errors.clear(`rows.${row.key}.text`);
                        }}
                      />
                      <FieldError store={errors} path={`rows.${row.key}.text`} />
                    </span>
                  )}
                </form.Field>
              </>
            )}
          />
        )}
      </form.Field>
    </form>
  );
}

function RowList({
  rows,
  onMove,
  onRemove,
  onAdd,
  onMarkErrors,
  renderRow,
}: {
  rows: Row[];
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onMarkErrors: () => void;
  renderRow: (row: Row, index: number) => ReactNode;
}) {
  // The control to focus again after a move: the same button of the same row.
  const refocus = useRef<{ key: string; control: "up" | "down" } | null>(null);
  useLayoutEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    refocus.current = null;
    const row = document.querySelector<HTMLElement>(`[data-row="${target.key}"]`);
    const button = row?.querySelector<HTMLButtonElement>(`[data-control="${target.control}"]`);
    // At an end, the button used is disabled: its pair keeps the focus in the row.
    const other = target.control === "up" ? "down" : "up";
    const usable =
      button && !button.disabled
        ? button
        : row?.querySelector<HTMLButtonElement>(`[data-control="${other}"]`);
    usable?.focus();
  });
  return (
    <div>
      <ol>
        {rows.map((row, i) => (
          <li key={row.key} data-row={row.key}>
            {renderRow(row, i)}
            <button
              type="button"
              data-control="up"
              disabled={i === 0}
              onClick={() => {
                refocus.current = { key: row.key, control: "up" };
                onMove(i, i - 1);
              }}
            >
              Up
            </button>
            <button
              type="button"
              data-control="down"
              disabled={i === rows.length - 1}
              onClick={() => {
                refocus.current = { key: row.key, control: "down" };
                onMove(i, i + 1);
              }}
            >
              Down
            </button>
            <button type="button" data-control="remove" onClick={() => onRemove(i)}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <button type="button" onClick={onAdd}>
        Add row
      </button>
      <button type="button" onClick={onMarkErrors}>
        Mark errors
      </button>
    </div>
  );
}

const which = new URLSearchParams(window.location.search).get("case");
const root = document.getElementById("root");
if (root === null) throw new Error("No root");
createRoot(root).render(<StrictMode>{which === "rows" ? <Rows /> : <Fields />}</StrictMode>);
