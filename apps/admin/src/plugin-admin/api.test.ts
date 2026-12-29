import { describe, expect, it } from "vitest";
import { splitPluginPath } from "../routes/plugin-page.lazy.tsx";
import { pluginApi } from "./api.ts";

function recording(status: number, body: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

describe("a plugin's API client (ADR 0037)", () => {
  it("calls the plugin's own routes as JSON, with the admin's cookie", async () => {
    const { calls, fetcher } = recording(200, '{"ok":true}');
    const api = pluginApi("@acme/reports", fetcher);
    expect(await api.post("/notes", { text: "hi" })).toEqual({ ok: true });
    expect(await api.get("notes")).toEqual({ ok: true });
    expect(calls.map((call) => [call.init.method, call.url])).toEqual([
      ["POST", "/api/plugins/@acme/reports/notes"],
      ["GET", "/api/plugins/@acme/reports/notes"],
    ]);
    expect(calls[0]?.init).toMatchObject({
      credentials: "same-origin",
      body: '{"text":"hi"}',
      headers: { "content-type": "application/json" },
    });
    expect(calls[1]?.init.body).toBeUndefined();
  });

  it("throws the server's message with the status and the body", async () => {
    const { fetcher } = recording(422, '{"error":{"code":"invalid","message":"text: Required"}}');
    const failed = pluginApi("@acme/reports", fetcher).put("/notes/1", {});
    await expect(failed).rejects.toMatchObject({ message: "text: Required", status: 422 });
    const plain = pluginApi("@acme/reports", recording(500, "boom").fetcher).delete("/x");
    await expect(plain).rejects.toMatchObject({ message: "DELETE /x answered 500", body: "boom" });
  });
});

describe("a plugin page's path", () => {
  it("is the package name, then the page", () => {
    expect(splitPluginPath("@acme/reports/members")).toEqual({
      plugin: "@acme/reports",
      page: "members",
    });
    expect(splitPluginPath("reports/members")).toEqual({ plugin: "reports", page: "members" });
    expect(splitPluginPath("reports")).toBeNull();
    expect(splitPluginPath("reports/")).toBeNull();
  });
});
