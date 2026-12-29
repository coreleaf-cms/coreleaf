import { ApiError, type MediaResponse } from "@coreleaf/sdk";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { uploadFile } from "./upload.ts";
import { createUploadQueue, type UploadQueue } from "./upload-queue.ts";

/**
 * A queue of uploads for one screen: the media lists load again after each
 * upload, and `onUploaded` hears about it.
 */
export function useUploads(onUploaded?: (media: MediaResponse) => void) {
  const queryClient = useQueryClient();
  // The latest callback, not the one of the first render.
  const latest = useRef(onUploaded);
  useEffect(() => {
    latest.current = onUploaded;
  });
  const [queue] = useState<UploadQueue>(() =>
    createUploadQueue((file, onProgress) => uploadFile(file, { onProgress }), {
      onUploaded: (uploaded) => {
        // A first load still under way may have been answered before this
        // upload: invalidating alone would keep its answer, so it is cancelled.
        const media = { queryKey: ["media"] };
        void queryClient.cancelQueries(media).then(() => queryClient.invalidateQueries(media));
        latest.current?.(uploaded);
      },
      describeError: (error) =>
        error instanceof ApiError || error instanceof Error ? error.message : String(error),
    }),
  );
  const items = useSyncExternalStore(queue.subscribe, queue.items, queue.items);
  return { items, add: queue.add, clearFinished: queue.clearFinished };
}
