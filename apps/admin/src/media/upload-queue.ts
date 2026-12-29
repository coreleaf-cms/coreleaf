import type { MediaResponse } from "@coreleaf/sdk";

/** At most this many files are sent at once; the rest wait their turn. */
export const UPLOAD_CONCURRENCY = 3;

export interface UploadItem {
  id: number;
  name: string;
  status: "queued" | "uploading" | "done" | "failed";
  /** From 0 to 1. */
  progress: number;
  error: string | null;
  media: MediaResponse | null;
}

export type Uploader = (
  file: File,
  onProgress: (fraction: number) => void,
) => Promise<MediaResponse>;

export interface UploadQueue {
  add(files: Iterable<File>): void;
  items(): readonly UploadItem[];
  /** Forgets the finished uploads, done or failed. */
  clearFinished(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * A queue of uploads that sends at most `concurrency` files at once (D9).
 * Items are replaced, never mutated, so React sees each change.
 */
export function createUploadQueue(
  upload: Uploader,
  options: {
    concurrency?: number;
    onUploaded?: (media: MediaResponse) => void;
    describeError?: (error: unknown) => string;
  } = {},
): UploadQueue {
  const concurrency = options.concurrency ?? UPLOAD_CONCURRENCY;
  const describe =
    options.describeError ??
    ((error: unknown) => (error instanceof Error ? error.message : String(error)));
  const files = new Map<number, File>();
  const listeners = new Set<() => void>();
  let items: UploadItem[] = [];
  let next = 1;

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const update = (id: number, change: Partial<UploadItem>) => {
    items = items.map((item) => (item.id === id ? { ...item, ...change } : item));
    notify();
  };

  function pump() {
    let running = items.filter((item) => item.status === "uploading").length;
    for (const item of items) {
      if (running >= concurrency) break;
      if (item.status !== "queued") continue;
      const file = files.get(item.id);
      if (file === undefined) continue;
      running += 1;
      update(item.id, { status: "uploading" });
      upload(file, (progress) => update(item.id, { progress }))
        .then((media) => {
          update(item.id, { status: "done", progress: 1, media });
          options.onUploaded?.(media);
        })
        .catch((error: unknown) => update(item.id, { status: "failed", error: describe(error) }))
        .finally(() => {
          files.delete(item.id);
          pump();
        });
    }
  }

  return {
    add(added) {
      const fresh: UploadItem[] = [];
      for (const file of added) {
        const id = next++;
        files.set(id, file);
        fresh.push({
          id,
          name: file.name,
          status: "queued",
          progress: 0,
          error: null,
          media: null,
        });
      }
      if (fresh.length === 0) return;
      items = [...items, ...fresh];
      notify();
      pump();
    },
    items: () => items,
    clearFinished() {
      items = items.filter((item) => item.status === "queued" || item.status === "uploading");
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
