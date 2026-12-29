import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bootTestServer, signInAdmin, testFolder } from "../test-helpers.ts";

const NAME = "@acme/export";

/** What the fixture's generator did, shared through the process: it runs in the server. */
interface Seen {
  produced: number;
  closed: boolean;
}
const seen = (): Seen => {
  const holder = globalThis as { __cmsDownloadTest?: Seen };
  holder.__cmsDownloadTest ??= { produced: 0, closed: false };
  return holder.__cmsDownloadTest;
};

afterEach(() => {
  delete (globalThis as { __cmsDownloadTest?: Seen }).__cmsDownloadTest;
});

function exportPlugin(dir: string, method = "GET") {
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: NAME, version: "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "plugin.json"),
    JSON.stringify({
      name: NAME,
      version: "1.0.0",
      engines: { cms: ">=0.1.0" },
      entry: "./dist/index.js",
      label: { label: "Export" },
      permissions: { "api:routes": true },
    }),
  );
  writeFileSync(
    join(dir, "dist", "index.js"),
    `export default {
  routes: [
    { method: ${JSON.stringify(method)}, path: "/rows", summary: "Rows", access: { capability: "plugins:manage" },
      response: { kind: "download", type: "text/csv", description: "The rows, as CSV" },
      handler: () => ({
        name: "Formularios — Contacto: ñandú/\\"2026\\"",
        body: (async function* () {
          const seen = (globalThis.__cmsDownloadTest ??= { produced: 0, closed: false });
          try {
            yield "id,name\\r\\n";
            for (let i = 1; i <= 20000; i += 1) {
              seen.produced += 1;
              yield i + ",row " + i + "\\r\\n";
            }
          } finally {
            seen.closed = true;
          }
        })(),
      }) },
  ],
};
`,
  );
}

async function site(method?: string) {
  const folder = testFolder();
  exportPlugin(join(folder, "export"), method);
  writeFileSync(
    join(folder, "cms.config.ts"),
    `export default ${JSON.stringify({ plugins: { packages: ["./export"] } })};\n`,
  );
  const server = await bootTestServer({ CMS_SITE_DIR: folder });
  const admin = await signInAdmin(server);
  const body = { plugin: NAME };
  await admin.post("/api/plugins/install", body);
  await admin.post("/api/plugins/approve", body);
  const activated = await admin.post("/api/plugins/activate", body);
  return { server, admin, activated };
}

describe("a plugin route's file (ADR 0038)", () => {
  it("is streamed as the handler yields it, under a name the core builds", async () => {
    const { server, admin } = await site();
    const res = await server.app.request(`/api/plugins/${NAME}/rows`, {
      headers: { cookie: admin.cookie ?? "" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="formularios-contacto-nandu-2026-\d{4}-\d{2}-\d{2}\.csv"$/,
    );

    // Pulled by the reader: the handler is not run ahead of it.
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe("id,name\r\n");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen().produced).toBeLessThanOrEqual(2);
    let text = "";
    const decoder = new TextDecoder();
    for (let chunk = await reader.read(); chunk.done !== true; chunk = await reader.read()) {
      text += decoder.decode(chunk.value, { stream: true });
    }
    expect(seen().produced).toBe(20000);
    expect(seen().closed).toBe(true);
    expect(text.split("\r\n").at(-2)).toBe("20000,row 20000");
  });

  it("stops the handler when the client goes away", async () => {
    const { server, admin } = await site();
    const res = await server.app.request(`/api/plugins/${NAME}/rows`, {
      headers: { cookie: admin.cookie ?? "" },
    });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await reader.cancel();
    expect(seen().closed).toBe(true);
    expect(seen().produced).toBeLessThan(20000);
  });

  it("is downloaded with GET only", async () => {
    const { activated } = await site("POST");
    expect(activated.status).toBe(422);
    // Refused by definePlugin (plugin-kit's plugin-route.test.ts gives the reason).
    expect(JSON.stringify(activated.body)).toContain("not definePlugin");
  });
});
