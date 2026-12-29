import type { PluginApiClient, PluginApiError } from "@coreleaf/admin-ui";

/**
 * The client a plugin's admin module gets for its own routes (ADR 0037). A
 * convenience, not a limit: the module runs in this origin with the
 * administrator's cookie and could call any API the administrator can.
 */
export function pluginApi(plugin: string, fetcher: typeof fetch = fetch): PluginApiClient {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetcher(`/api/plugins/${plugin}${path.startsWith("/") ? path : `/${path}`}`, {
      method,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text === "" ? undefined : JSON.parse(text);
    } catch {
      // Not JSON: the text as it came.
    }
    if (!res.ok) {
      const message =
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof (parsed as { error?: { message?: unknown } }).error?.message === "string"
          ? String((parsed as { error: { message: string } }).error.message)
          : `${method} ${path} answered ${res.status}`;
      throw Object.assign(new Error(message), {
        status: res.status,
        body: parsed,
      }) as PluginApiError;
    }
    return parsed as T;
  }
  return {
    request,
    get: (path) => request("GET", path),
    post: (path, body) => request("POST", path, body),
    put: (path, body) => request("PUT", path, body),
    patch: (path, body) => request("PATCH", path, body),
    delete: (path, body) => request("DELETE", path, body),
  };
}
