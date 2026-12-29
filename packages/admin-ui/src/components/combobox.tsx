import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { cn } from "../cn.ts";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Secondary text, shown under the label and searched too. */
  description?: string | undefined;
  /** More text to search, never shown (another name, a code). */
  keywords?: string | undefined;
}

export interface ComboboxProps {
  id?: string | undefined;
  name?: string | undefined;
  options: readonly ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  /** Shown when the search matches nothing. */
  emptyText: string;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | "true" | undefined;
  className?: string | undefined;
}

/** Lower case, without accents: "Español" is found by "espanol". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** The options whose label, description, keywords or value contain every word of the query. */
export function filterOptions(options: readonly ComboboxOption[], query: string): ComboboxOption[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...options];
  return options.filter((option) => {
    const text = fold(
      [option.label, option.description ?? "", option.keywords ?? "", option.value].join(" "),
    );
    return words.every((word) => text.includes(word));
  });
}

/**
 * A text box that filters a list of options and picks one (the ARIA 1.2
 * combobox with a list box). The value is always one of the options: what is
 * typed only searches.
 */
export function Combobox({
  id,
  name,
  options,
  value,
  onChange,
  disabled,
  emptyText,
  className,
  ...aria
}: ComboboxProps) {
  const listId = useId();
  const selected = options.find((option) => option.value === value);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = query === null ? [...options] : filterOptions(options, query);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  function openAt(index: number) {
    setOpen(true);
    setActive(Math.max(0, index));
  }

  function close() {
    setOpen(false);
    setQuery(null);
  }

  function choose(option: ComboboxOption | undefined) {
    if (option !== undefined) onChange(option.value);
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open) openAt(shown.findIndex((option) => option.value === value));
        else setActive((index) => Math.min(index + 1, shown.length - 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) openAt(shown.findIndex((option) => option.value === value));
        else setActive((index) => Math.max(index - 1, 0));
        break;
      case "Home":
      case "End":
        if (!open) return;
        event.preventDefault();
        setActive(event.key === "Home" ? 0 : shown.length - 1);
        break;
      case "Enter":
        if (!open) return;
        event.preventDefault();
        choose(shown[active]);
        break;
      case "Escape":
        if (!open && query === null) return;
        event.preventDefault();
        close();
        break;
    }
  }

  const activeId = open && shown[active] !== undefined ? `${listId}-${active}` : undefined;

  return (
    <div className={cn("relative", className)}>
      <input
        id={id}
        name={name}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-describedby={aria["aria-describedby"]}
        aria-invalid={aria["aria-invalid"]}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={query ?? selected?.label ?? value}
        onChange={(event) => {
          setQuery(event.target.value);
          openAt(0);
        }}
        onFocus={(event) => event.target.select()}
        onClick={() => (open ? close() : openAt(shown.findIndex((o) => o.value === value)))}
        onBlur={close}
        onKeyDown={onKeyDown}
        className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-50 aria-invalid:border-danger"
      />
      <div
        id={listId}
        ref={list}
        role="listbox"
        hidden={!open}
        className="absolute z-50 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-surface p-1 text-sm shadow-md"
      >
        {shown.length === 0 && <p className="px-2 py-1.5 text-muted-foreground">{emptyText}</p>}
        {shown.map((option, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks options from the text box (aria-activedescendant).
          <div
            key={option.value}
            id={`${listId}-${index}`}
            data-index={index}
            role="option"
            tabIndex={-1}
            aria-selected={option.value === value}
            data-active={index === active || undefined}
            // Keeps the focus in the text box; the click picks the option.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setActive(index)}
            onClick={() => choose(option)}
            className="flex cursor-default flex-col rounded-sm px-2 py-1.5 data-active:bg-muted aria-selected:font-medium"
          >
            <span>{option.label}</span>
            {option.description !== undefined && (
              <span className="text-xs text-muted-foreground">{option.description}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
