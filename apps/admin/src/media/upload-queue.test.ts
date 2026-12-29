import type { MediaResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { createUploadQueue } from "./upload-queue.ts";

/** An upload the test finishes by hand. */
function controlled() {
  const pending = new Map<
    string,
    { progress(f: number): void; resolve(m: MediaResponse): void; reject(e: Error): void }
  >();
  const upload = (file: File, progress: (f: number) => void) =>
    new Promise<MediaResponse>((resolve, reject) => {
      pending.set(file.name, { progress, resolve, reject });
    });
  return { upload, pending };
}
const file = (name: string) => new File(["x"], name, { type: "image/png" });
const media = (id: string) => ({ id }) as MediaResponse;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("upload queue", () => {
  it("sends at most three files at once and starts the next as one ends", async () => {
    const { upload, pending } = controlled();
    const uploaded: string[] = [];
    const queue = createUploadQueue(upload, { onUploaded: (m) => uploaded.push(m.id) });
    queue.add(["a", "b", "c", "d", "e"].map(file));
    const status = () => queue.items().map((item) => item.status);
    expect(status()).toEqual(["uploading", "uploading", "uploading", "queued", "queued"]);

    pending.get("a")?.progress(0.5);
    expect(queue.items()[0]?.progress).toBe(0.5);
    pending.get("a")?.resolve(media("m-a"));
    await flush();
    expect(status()).toEqual(["done", "uploading", "uploading", "uploading", "queued"]);
    expect(uploaded).toEqual(["m-a"]);

    pending.get("b")?.reject(new Error("Too large"));
    await flush();
    expect(queue.items()[1]).toMatchObject({ status: "failed", error: "Too large" });
    expect(status()[4]).toBe("uploading");

    queue.clearFinished();
    expect(queue.items().map((item) => item.name)).toEqual(["c", "d", "e"]);
  });

  it("tells subscribers about every change", () => {
    const { upload } = controlled();
    const queue = createUploadQueue(upload);
    let calls = 0;
    const unsubscribe = queue.subscribe(() => {
      calls += 1;
    });
    queue.add([file("a")]);
    expect(calls).toBeGreaterThan(0);
    unsubscribe();
    const before = calls;
    queue.add([file("b")]);
    expect(calls).toBe(before);
  });
});
