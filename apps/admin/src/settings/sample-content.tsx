import { Button, useTranslate } from "@coreleaf/admin-ui";
import { api, type SampleContentResponse } from "@coreleaf/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { cms } from "../client.ts";
import { coreMessages } from "../messages.ts";
import { sampleContentQuery } from "../queries.ts";

/** Once a load is over, every screen reads the content it made. */
function useRefreshWhenLoaded(status: SampleContentResponse["status"] | undefined): void {
  const queryClient = useQueryClient();
  const previous = useRef(status);
  useEffect(() => {
    if (previous.current === "loading" && status !== "loading")
      void queryClient.invalidateQueries();
    previous.current = status;
  }, [status, queryClient]);
}

/**
 * The dashboard's line about the sample content (ADR 0063): while it loads,
 * then how it went, right after the installer; a failure links to System.
 */
export function SampleContentStatus({ welcome }: { welcome: boolean }) {
  const t = useTranslate(coreMessages);
  const data = useQuery(sampleContentQuery).data;
  useRefreshWhenLoaded(data?.status);
  if (data === undefined) return null;
  if (data.status === "loading") {
    return (
      <p role="status" className="rounded-lg border border-border bg-surface p-4 text-sm">
        {t("sampleContent.loading")}
      </p>
    );
  }
  if (data.status === "failed") {
    return (
      <div role="alert" className="rounded-md border border-danger p-4 text-sm">
        <p>
          {t("sampleContent.failed")}{" "}
          <Link
            to="/settings/$section"
            params={{ section: "system" }}
            className="font-medium underline underline-offset-2"
          >
            {t("dashboard.hooksLink")}
          </Link>
        </p>
      </div>
    );
  }
  if (data.status === "loaded" && welcome) {
    return (
      <p role="status" className="rounded-lg border border-border bg-surface p-4 text-sm">
        {t("sampleContent.loaded")}
      </p>
    );
  }
  return null;
}

/** System's part: a load in progress, or a failed one with "Retry" and "Discard". */
export function SampleContentSection() {
  const t = useTranslate(coreMessages);
  const queryClient = useQueryClient();
  const data = useQuery(sampleContentQuery).data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useRefreshWhenLoaded(data?.status);
  if (data === undefined || (data.status !== "loading" && data.status !== "failed")) return null;

  async function act(route: "retry" | "discard") {
    setBusy(true);
    setError(null);
    try {
      const next = await cms.request(api.system.sampleContent[route]);
      queryClient.setQueryData(sampleContentQuery.queryKey, next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="system-sample-content" className="flex flex-col gap-2">
      <h2 id="system-sample-content" className="text-lg font-semibold">
        {t("sampleContent.title")}
      </h2>
      {data.status === "loading" ? (
        <p role="status">{t("sampleContent.loading")}</p>
      ) : (
        <div className="flex flex-col gap-3 rounded-md border border-border p-3">
          <p>{t("sampleContent.failed")}</p>
          {data.error !== null && (
            <p className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
              {data.error}
            </p>
          )}
          {data.problems.length > 0 && (
            <ul className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
              {data.problems.map((problem) => (
                <li key={`${problem.path.join(".")}:${problem.message}`}>
                  <code>{problem.path.join(".")}</code>: {problem.message}
                </li>
              ))}
            </ul>
          )}
          {data.undoError !== null && (
            <p className="text-danger">
              {t("sampleContent.undoFailed", { error: data.undoError })}
            </p>
          )}
          {!data.empty && <p className="text-muted-foreground">{t("sampleContent.notEmpty")}</p>}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              disabled={busy || !data.empty}
              onClick={() => void act("retry")}
            >
              {t("sampleContent.retry")}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void act("discard")}>
              {t("sampleContent.discard")}
            </Button>
          </div>
          {error !== null && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
