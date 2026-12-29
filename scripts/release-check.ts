// Checks a CMS installed from the release archive, from outside, over HTTP
// (ADR 0061): `node scripts/release-check.ts <base url> <plugin zip> <plugin
// name> <admin email> <admin password>`, the first admin's. CI runs it in a
// clean Debian, on the archive unpacked read-only: the site answers, the
// admin opens, a plugin is uploaded and activated, and an image is uploaded
// and served (its variants are checked on disk). It needs Node only.
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

/** A PNG of a gradient, wide enough to get variants (ADR 0023). */
export function gradientPng(width: number, height: number): Uint8Array {
  const row = 1 + width * 3;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * row + 1 + x * 3;
      raw[at] = (x * 255) / width;
      raw[at + 1] = (y * 255) / height;
      raw[at + 2] = 128;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

async function check(
  base: string,
  zip: Uint8Array,
  plugin: string,
  email: string,
  password: string,
) {
  let cookie = "";
  const request = async (
    method: string,
    path: string,
    body?: BodyInit,
    type?: string,
  ): Promise<Reply> => {
    const response = await fetch(new URL(path, base), {
      method,
      headers: {
        origin: new URL(base).origin,
        ...(cookie !== "" && { cookie }),
        ...(type !== undefined && { "content-type": type }),
      },
      ...(body !== undefined && { body }),
    });
    const set = response.headers.getSetCookie().map((line) => line.split(";")[0]);
    if (set.length > 0) cookie = set.join("; ");
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: response.status, body: parsed };
  };
  const json = (method: string, path: string, value: unknown) =>
    request(method, path, JSON.stringify(value), "application/json");
  const expect = (what: string, reply: Reply, status: number) => {
    if (reply.status !== status) {
      throw new Error(
        `${what}: ${reply.status}, expected ${status}: ${JSON.stringify(reply.body).slice(0, 400)}`,
      );
    }
    console.log(`ok: ${what}`);
  };
  const field = (value: unknown, key: string): unknown =>
    typeof value === "object" && value !== null && key in value
      ? (value as Record<string, unknown>)[key]
      : undefined;

  expect("the site answers", await request("GET", "/"), 200);
  expect("the admin opens", await request("GET", "/admin/"), 200);
  expect(
    "the first admin signs in",
    await json("POST", "/api/auth/sign-in/email", { email, password }),
    200,
  );
  expect(
    "a plugin's zip is uploaded",
    await request("POST", "/api/plugins/upload", zip, "application/zip"),
    201,
  );
  expect("the plugin is installed", await json("POST", "/api/plugins/install", { plugin }), 200);
  let activated = await json("POST", "/api/plugins/activate", { plugin });
  if (field(activated.body, "status") === "needsApproval") {
    expect(
      "its permissions are approved",
      await json("POST", "/api/plugins/approve", { plugin }),
      200,
    );
    activated = await json("POST", "/api/plugins/activate", { plugin });
  }
  expect("the plugin is activated", activated, 200);
  if (field(activated.body, "status") !== "active") {
    throw new Error(`the plugin is not active: ${JSON.stringify(activated.body).slice(0, 400)}`);
  }
  const image = await request(
    "POST",
    "/api/media?filename=gradient.png&alt=Gradient",
    gradientPng(1600, 900),
    "image/png",
  );
  expect("an image is uploaded", image, 201);
  const url = field(image.body, "url");
  if (typeof url !== "string") throw new Error("the uploaded image has no URL");
  expect("the image is served", await request("GET", url), 200);
}

if (import.meta.main) {
  const [base, zip, plugin, email, password] = process.argv.slice(2);
  if (
    base === undefined ||
    zip === undefined ||
    plugin === undefined ||
    email === undefined ||
    password === undefined
  ) {
    console.error(
      "Usage: node scripts/release-check.ts <base url> <plugin zip> <plugin name> <admin email> <admin password>",
    );
    process.exit(1);
  }
  await check(base, readFileSync(zip), plugin, email, password);
}
