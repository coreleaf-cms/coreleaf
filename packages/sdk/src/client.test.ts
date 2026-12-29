import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { api } from "./api.ts";
import { ApiError, createClient, fillPath, queryString, readResponse } from "./client.ts";
import type { EntryResponse } from "./routes/entries.ts";
import type { MeResponse } from "./routes/system.ts";

const me: MeResponse = {
  id: "u1",
  name: "Ana",
  email: "ana@example.com",
  role: "editor",
  capabilities: ["entries:create"],
  mustChangePassword: false,
  version: "0.4.0",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A client whose fetch answers with `reply` and records each call. */
function clientWith(reply: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return reply(url, init);
  });
  return { client: createClient({ baseUrl: "https://cms.example.com/", fetch }), calls };
}

describe("paths and queries", () => {
  it("fill and encode the params", () => {
    expect(
      fillPath("/api/collections/:collection/entries/:id", { collection: "posts", id: "a/b" }),
    ).toBe("/api/collections/posts/entries/a%2Fb");
    expect(() => fillPath("/api/users/:id", {})).toThrow(/Missing the path parameter "id"/);
  });

  it("leave out undefined values and join lists", () => {
    expect(queryString({ limit: 10, status: ["draft", "review"], parent: undefined })).toBe(
      "?limit=10&status=draft%2Creview",
    );
    expect(queryString({})).toBe("");
    expect(queryString({ "filter.kind": ["b", "a"], limit: 10 })).toBe(
      "?filter.kind=b&filter.kind=a&limit=10",
    );
  });
});

describe("createClient", () => {
  it("returns the response, checked against the contract", async () => {
    const { client, calls } = clientWith(() => json(200, me));
    const result = await client.request(api.me);
    expectTypeOf(result).toEqualTypeOf<MeResponse>();
    expect(result).toEqual(me);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/me");
    expect(calls[0]?.init).toMatchObject({ method: "GET", credentials: "same-origin" });
  });

  it("sends params, query and a JSON body", async () => {
    const { client, calls } = clientWith(() => json(400, { error: { code: "x", message: "x" } }));
    await expect(
      client.request(api.entries.update, {
        params: { collection: "posts", id: "e1" },
        body: { values: { title: "Hi" }, expectedVersion: 2 },
      }),
    ).rejects.toThrow(ApiError);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/collections/posts/entries/e1");
    expect(calls[0]?.init.method).toBe("PATCH");
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "application/json" });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      values: { title: "Hi" },
      expectedVersion: 2,
    });

    const list = clientWith(() => json(200, { items: [], total: 0, limit: 5, offset: 0 }));
    await list.client.request(api.entries.list, {
      params: { collection: "posts" },
      query: { limit: 5, status: "draft,review" },
    });
    expect(list.calls[0]?.url).toBe(
      "https://cms.example.com/api/collections/posts/entries?limit=5&status=draft%2Creview",
    );
    const get = () =>
      client.request(api.entries.get, { params: { collection: "posts", id: "e1" } });
    expectTypeOf(get).returns.resolves.toEqualTypeOf<EntryResponse>();
  });

  it("requires the inputs the contract needs, at compile time", () => {
    const { client } = clientWith(() => json(204, null));
    // @ts-expect-error: the params of the path are required.
    void client.request(api.users.get).catch(() => {});
    // @ts-expect-error: the body must match the contract.
    void client.request(api.users.create, { body: { name: 1 } }).catch(() => {});
  });

  it("sends the bytes of an upload with their type", async () => {
    const media = {
      id: "m1",
      url: "/media/x.png",
      storageKey: "x.png",
      filename: "x.png",
      mime: "image/png",
      size: 3,
      width: null,
      height: null,
      alt: null,
      checksum: null,
      storage: "local",
      variants: [],
      createdBy: null,
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
    };
    const { client, calls } = clientWith(() => json(201, media));
    const bytes = new Uint8Array([1, 2, 3]);
    await client.request(api.media.upload, {
      query: { filename: "x.png" },
      body: bytes,
      contentType: "image/png",
    });
    expect(calls[0]?.url).toBe("https://cms.example.com/api/media?filename=x.png");
    expect(calls[0]?.init.headers).toMatchObject({ "content-type": "image/png" });
    expect(calls[0]?.init.body).toBe(bytes);
  });

  it("returns undefined for an empty response", async () => {
    const { client } = clientWith(() => new Response(null, { status: 204 }));
    const result = await client.request(api.users.setPassword, {
      params: { id: "u1" },
      body: { password: "correct horse" },
    });
    expectTypeOf(result).toEqualTypeOf<undefined>();
    expect(result).toBeUndefined();
  });

  it("refuses a response that does not match the contract", async () => {
    const { client } = clientWith(() => json(200, { ...me, role: "owner" }));
    const error = await client.request(api.me).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 200, code: "invalid_response" });
  });

  it("throws the API's error with its issues and details", async () => {
    const { client } = clientWith(() =>
      json(400, {
        error: {
          code: "validation",
          message: "Invalid input",
          issues: [{ path: ["body", "name"], message: "Required" }],
          details: { hint: 1 },
        },
      }),
    );
    const error = await client
      .request(api.users.create, {
        body: { name: "", email: "a@b.c", role: "editor", password: "x" },
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "validation",
      message: "Invalid input",
      issues: [{ path: ["body", "name"], message: "Required" }],
      details: { hint: 1 },
    });
  });

  it("reports an answer outside the API's shape, and an unreachable server", async () => {
    const html = clientWith(() => new Response("<h1>Bad gateway</h1>", { status: 502 }));
    expect(await html.client.request(api.me).catch((e: unknown) => e)).toMatchObject({
      status: 502,
      code: "unknown",
      message: "GET /api/me failed with 502",
    });

    const down = clientWith(() => {
      throw new TypeError("fetch failed");
    });
    const error = await down.client.request(api.me).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 0, code: "network" });
    expect((error as ApiError).cause).toBeInstanceOf(TypeError);
  });

  it("lets an aborted call reject as aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const { client } = clientWith((_, init) => {
      init.signal?.throwIfAborted();
      return json(200, me);
    });
    const error = await client.request(api.me, { signal: controller.signal }).catch((e) => e);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe("AbortError");
  });

  it("signs in and out through Better Auth, with its own error shape", async () => {
    const { client, calls } = clientWith((url) =>
      url.endsWith("/sign-in/email")
        ? json(401, { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" })
        : json(200, { success: true }),
    );
    const error = await client.auth
      .signIn({ email: "a@b.c", password: "nope" })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 401, code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ email: "a@b.c", password: "nope" });
    await client.auth.signOut();
    expect(calls[1]?.url).toBe("https://cms.example.com/api/auth/sign-out");
    expect(calls[1]?.init.method).toBe("POST");
  });
});

describe("readResponse", () => {
  it("checks a response received by another transport like request does", () => {
    expect(readResponse(api.me, 200, JSON.stringify(me))).toEqual(me);
    expect(() => readResponse(api.me, 200, JSON.stringify({ ...me, role: "owner" }))).toThrow(
      expect.objectContaining({ code: "invalid_response" }),
    );
    expect(readResponse(api.media.delete, 204, "")).toBeUndefined();
  });

  it("throws the API's error with its details", () => {
    const body = JSON.stringify({
      error: { code: "payload_too_large", message: "Too large", details: { maxBytes: 10 } },
    });
    const error = (() => {
      try {
        return readResponse(api.media.upload, 413, body);
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 413,
      code: "payload_too_large",
      details: { maxBytes: 10 },
    });
    expect(() => readResponse(api.me, 502, "Bad gateway")).toThrow(
      expect.objectContaining({ status: 502, code: "unknown" }),
    );
  });
});
