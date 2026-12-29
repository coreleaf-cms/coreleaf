import { describe, expect, it } from "vitest";
import { definePlugin } from "./plugin.ts";
import { pluginWebhook } from "./webhook.ts";

describe("webhooks in definePlugin", () => {
  const hook = (path: string) => pluginWebhook({ path, summary: "A hook", handler: () => {} });

  it("takes lowercase paths, once each, and checks limits and replay headers", () => {
    expect(() =>
      definePlugin({ webhooks: [hook("/stripe"), hook("/payments/paypal")] }),
    ).not.toThrow();
    expect(() => definePlugin({ webhooks: [hook("/stripe"), hook("/stripe")] })).toThrow(
      /declared twice/,
    );
    expect(() => definePlugin({ webhooks: [hook("/Stripe")] })).toThrow(/lowercase segments/);
    expect(() => definePlugin({ webhooks: [hook("/")] })).toThrow(/lowercase segments/);
    expect(() =>
      definePlugin({ webhooks: [{ ...hook("/a"), maxBytes: 2 * 1024 * 1024 }] }),
    ).toThrow();
    expect(() =>
      definePlugin({ webhooks: [{ ...hook("/a"), replay: { timestamp: "X-Time", id: "x-id" } }] }),
    ).toThrow(/lowercase/);
  });
});
