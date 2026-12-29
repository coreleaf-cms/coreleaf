import { ApiError, api, type MediaResponse, readResponse } from "@coreleaf/sdk";

export interface UploadOptions {
  /** From 0 to 1, as the bytes leave the browser. */
  onProgress?: ((fraction: number) => void) | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * Uploads one file to the media library. `fetch` does not report the progress
 * of a request body, so this uses `XMLHttpRequest`; the answer is checked with
 * the same contract the API client uses (`readResponse`).
 */
export function uploadFile(file: File, options: UploadOptions = {}): Promise<MediaResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/media?${new URLSearchParams({ filename: file.name })}`);
    xhr.setRequestHeader("accept", "application/json");
    xhr.setRequestHeader("content-type", file.type === "" ? "application/octet-stream" : file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(event.loaded / event.total);
      }
    };
    xhr.onload = () => {
      try {
        resolve(readResponse(api.media.upload, xhr.status, xhr.responseText));
      } catch (error) {
        reject(error);
      }
    };
    xhr.onerror = () =>
      reject(new ApiError(0, "network", "POST /api/media could not reach the server"));
    xhr.onabort = () => reject(new DOMException("The upload was cancelled", "AbortError"));
    options.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}
