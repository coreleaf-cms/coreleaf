import { Button } from "@coreleaf/admin-ui";
import { useId, useRef, useState } from "react";

/**
 * Picks a zip and sends it (ADR 0044). The upload only keeps and checks the
 * package: nothing of it runs, so no confirmation comes before it; the
 * screen says what to do next with what was uploaded.
 */
export function PackageUpload(props: {
  label: string;
  help: string;
  button: string;
  busy: boolean;
  onUpload: (file: File) => Promise<void>;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (file === null) return;
        void props.onUpload(file).then(() => {
          setFile(null);
          if (input.current !== null) input.current.value = "";
        });
      }}
    >
      <label htmlFor={id} className="font-medium">
        {props.label}
      </label>
      <p id={`${id}-help`} className="text-sm text-muted-foreground">
        {props.help}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          id={id}
          type="file"
          accept=".zip,application/zip"
          aria-describedby={`${id}-help`}
          className="text-sm"
          onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)}
        />
        <Button type="submit" size="sm" disabled={props.busy || file === null}>
          {props.button}
        </Button>
      </div>
    </form>
  );
}
