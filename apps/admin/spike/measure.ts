// Measures the TanStack Form spike of phase 2, task 4, against fixed criteria.
// Local only: timings on CI runners are noisy. `pnpm --filter @coreleaf/admin spike:forms`.
//
// 1. Typing in the 30th field renders no other field (counted in development).
// 2. Per keystroke in the 30th field, from keydown to the next frame, with the CPU
//    slowed down 4x: p95 under 50 ms (production build).
// 3. In a multiple group of 20 rows (relation, media, text), adding, removing and
//    moving rows up and down keeps values, errors and focus on the right row.
import { chromium, type Page } from "@playwright/test";
import { build, createServer, preview } from "vite";

const config = `${import.meta.dirname}/vite.config.ts`;
const KEYSTROKES = 60;
const P95_LIMIT_MS = 50;

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) failures.push(message);
};

async function renders(page: Page, url: string) {
  await page.goto(`${url}?case=fields`);
  const before = await page.evaluate(() => ({ ...window.renders }));
  await page.locator("#f30").pressSequentially("hello world", { delay: 10 });
  const after = await page.evaluate(() => ({ ...window.renders }));
  const others = Object.keys(after).filter(
    (name) => name !== "f30" && after[name] !== before[name],
  );
  check(others.length === 0, `typing in f30 rendered other fields: ${others.join(", ")}`);
  const typed = "f30";
  return { f30: (after[typed] ?? 0) - (before[typed] ?? 0), others: others.length };
}

async function latency(page: Page, url: string) {
  await page.goto(`${url}?case=fields`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.evaluate(() => {
    const times: number[] = [];
    Object.assign(window, { latencies: times });
    document.getElementById("f30")?.addEventListener(
      "keydown",
      () => {
        performance.mark("key");
        // The frame that shows the keystroke: after its paint.
        requestAnimationFrame(() =>
          setTimeout(() => times.push(performance.measure("frame", "key").duration), 0),
        );
      },
      { capture: true },
    );
  });
  const input = page.locator("#f30");
  await input.focus();
  for (let i = 0; i < KEYSTROKES; i += 1) {
    await page.keyboard.press(i % 10 === 9 ? "Backspace" : "a");
    await page.waitForTimeout(60);
  }
  const times = await page.evaluate(() => (window as unknown as { latencies: number[] }).latencies);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? NaN;
  const result = { samples: times.length, p50: at(0.5), p95: at(0.95), max: at(1) };
  check(times.length === KEYSTROKES, `measured ${times.length} of ${KEYSTROKES} keystrokes`);
  check(
    result.p95 < P95_LIMIT_MS,
    `p95 ${result.p95.toFixed(1)} ms is not under ${P95_LIMIT_MS} ms`,
  );
  return result;
}

interface Expected {
  relation: string;
  media: string;
  text: string;
  error: boolean;
}

async function rows(page: Page, url: string) {
  await page.goto(`${url}?case=rows`);
  const expected = new Map<string, Expected>();
  for (let i = 1; i <= 20; i += 1) {
    expected.set(`r${i}`, {
      relation: `entry-${((i - 1) % 5) + 1}`,
      media: `media-${((i - 1) % 7) + 1}`,
      text: `row ${i}`,
      error: false,
    });
  }
  let order = [...expected.keys()];
  let steps = 0;

  async function verify(step: string, focusedRow?: string) {
    steps += 1;
    const seen = await page.locator("[data-row]").evaluateAll((items) =>
      items.map((item) => ({
        key: item.getAttribute("data-row") ?? "",
        relation: item.querySelectorAll("select")[0]?.value ?? "",
        media: item.querySelectorAll("select")[1]?.value ?? "",
        text: item.querySelector("input")?.value ?? "",
        error: item.querySelector("[data-error]")?.textContent ?? "",
      })),
    );
    check(
      seen.map((row) => row.key).join() === order.join(),
      `${step}: rows in order ${seen.map((row) => row.key).join()}, expected ${order.join()}`,
    );
    for (const row of seen) {
      const want = expected.get(row.key);
      if (want === undefined) continue;
      check(row.relation === want.relation, `${step}: relation of ${row.key} is ${row.relation}`);
      check(row.media === want.media, `${step}: media of ${row.key} is ${row.media}`);
      check(row.text === want.text, `${step}: text of ${row.key} is "${row.text}"`);
      const error = want.error ? `error ${row.key}` : "";
      check(
        row.error === error,
        `${step}: error of ${row.key} is "${row.error}", expected "${error}"`,
      );
    }
    if (focusedRow !== undefined) {
      const focused = await page.evaluate(
        () => document.activeElement?.closest("[data-row]")?.getAttribute("data-row") ?? null,
      );
      check(focused === focusedRow, `${step}: focus is on row ${focused}, expected ${focusedRow}`);
    }
  }

  const row = (key: string) => page.locator(`[data-row="${key}"]`);
  /** Moves with the keyboard, as a keyboard user does: focus the button, press Enter. */
  async function move(key: string, direction: "up" | "down", times = 1) {
    for (let n = 0; n < times; n += 1) {
      const index = order.indexOf(key);
      const to = direction === "up" ? index - 1 : index + 1;
      if (n === 0) await row(key).locator(`[data-control="${direction}"]`).focus();
      await page.keyboard.press("Enter");
      if (to >= 0 && to < order.length) {
        order.splice(to, 0, ...order.splice(index, 1));
      }
      await verify(`move ${key} ${direction} (${n + 1})`, key);
    }
  }

  await verify("initial");
  await page.getByRole("button", { name: "Mark errors" }).click();
  order.forEach((key, i) => {
    const want = expected.get(key);
    if (want !== undefined) want.error = i % 2 === 0;
  });
  await verify("errors marked");

  // Edit a row, so the move carries a changed value too.
  await row("r4").locator("input").fill("changed 4"); // r4 had no error
  await row("r4").locator("select").first().selectOption("entry-5");
  Object.assign(expected.get("r4") ?? {}, { text: "changed 4", relation: "entry-5" });
  await verify("edit r4");

  await move("r4", "up", 3); // to the top: the up button becomes disabled
  await move("r1", "down", 5);
  await move("r20", "up", 2);
  await move("r18", "down"); // to the end: the down button becomes disabled

  await row("r7").locator('[data-control="remove"]').click();
  order = order.filter((key) => key !== "r7");
  await verify("remove r7");
  await row(order[0] ?? "")
    .locator('[data-control="remove"]')
    .click();
  order = order.slice(1);
  await verify("remove first");

  await page.getByRole("button", { name: "Add row" }).click();
  expected.set("n1", { relation: "entry-1", media: "media-1", text: "new 1", error: false });
  order.push("n1");
  await verify("add n1");
  await move("n1", "up", 4);
  await row("n1").locator("input").fill("new one");
  Object.assign(expected.get("n1") ?? {}, { text: "new one" });
  await move("n1", "down", 2);

  return { rows: order.length, checks: steps };
}

await build({ configFile: config, mode: "production" });
const prod = await preview({ configFile: config, preview: { port: 4174, strictPort: true } });
const dev = await createServer({ configFile: config, server: { port: 5174, strictPort: true } });
await dev.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const results = {
    renders: await renders(page, "http://localhost:5174/"),
    latency: await latency(page, "http://localhost:4174/"),
    rows: await rows(page, "http://localhost:4174/"),
  };
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  await dev.close();
  await new Promise<void>((resolve) => prod.httpServer.close(() => resolve()));
}
if (failures.length > 0) {
  console.error(`\nFAILED:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nAll criteria pass.");
