import { describe, expect, it } from "vitest";
import { EMBED_PROVIDERS, embedFrameOrigins, normalizeEmbedUrl } from "./embed.ts";

describe("embed providers", () => {
  it("allow YouTube and Vimeo, framed from their embed origins", () => {
    expect(Object.keys(EMBED_PROVIDERS).sort()).toEqual(["vimeo", "youtube"]);
    expect(embedFrameOrigins()).toEqual([
      "https://player.vimeo.com",
      "https://www.youtube-nocookie.com",
    ]);
  });

  it("use https origins without paths", () => {
    for (const origin of embedFrameOrigins()) {
      expect(origin).toMatch(/^https:\/\/[a-z0-9.-]+$/);
    }
  });
});

describe("normalizeEmbedUrl", () => {
  const watch = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

  it.each([
    watch,
    "https://youtube.com/watch?v=aqz-KE-bpKQ&list=PL1&si=abc",
    "https://m.youtube.com/watch?feature=share&v=aqz-KE-bpKQ",
    "https://youtu.be/aqz-KE-bpKQ?si=abc",
    "https://www.youtube.com/shorts/aqz-KE-bpKQ",
    "https://www.youtube.com/embed/aqz-KE-bpKQ",
    "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
  ])("normalizes %s", (url) => {
    expect(normalizeEmbedUrl(url)?.url).toBe(watch);
  });

  it("keeps only the start time", () => {
    for (const url of [
      "https://youtu.be/aqz-KE-bpKQ?t=90",
      "https://youtu.be/aqz-KE-bpKQ?t=1m30s",
      "https://www.youtube.com/embed/aqz-KE-bpKQ?start=90&autoplay=1",
    ]) {
      expect(normalizeEmbedUrl(url)).toMatchObject({
        url: `${watch}&t=90`,
        playerUrl: "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?start=90",
      });
    }
    expect(normalizeEmbedUrl("https://player.vimeo.com/video/76979871?autoplay=1#t=30s")).toEqual({
      provider: "vimeo",
      url: "https://vimeo.com/76979871#t=30s",
      playerUrl: "https://player.vimeo.com/video/76979871#t=30s",
    });
  });

  it("keeps the hash of an unlisted Vimeo video, and the start time", () => {
    for (const url of [
      "https://vimeo.com/76979871/abcdef1234#t=30s",
      "https://vimeo.com/76979871?h=abcdef1234&share=copy#t=30s",
      "https://player.vimeo.com/video/76979871?h=abcdef1234&badge=0#t=30s",
    ]) {
      expect(normalizeEmbedUrl(url)).toEqual({
        provider: "vimeo",
        url: "https://vimeo.com/76979871/abcdef1234#t=30s",
        playerUrl: "https://player.vimeo.com/video/76979871?h=abcdef1234#t=30s",
      });
    }
  });

  it("is stable: a normalized URL normalizes to itself", () => {
    for (const url of [watch, `${watch}&t=5`, "https://vimeo.com/76979871#t=30s"]) {
      expect(normalizeEmbedUrl(url)?.url).toBe(url);
    }
  });

  it("frames players only from the origins of the CSP list", () => {
    for (const url of [watch, "https://vimeo.com/76979871"]) {
      const player = normalizeEmbedUrl(url)?.playerUrl ?? "";
      expect(embedFrameOrigins()).toContain(new URL(player).origin);
    }
  });

  it.each([
    "http://youtu.be/aqz-KE-bpKQ",
    "javascript:alert(1)",
    "https://youtube.com.evil.example/watch?v=aqz-KE-bpKQ",
    "https://evil.example/watch?v=aqz-KE-bpKQ",
    "https://user@youtu.be/aqz-KE-bpKQ",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/@channel",
    "https://vimeo.com/76979871/not a hash",
    "https://player.vimeo.com/video/76979871?h=%22%3E",
    "https://vimeo.com/channels/staffpicks",
    '<iframe src="https://youtu.be/aqz-KE-bpKQ"></iframe>',
  ])("refuses %s", (url) => {
    expect(normalizeEmbedUrl(url)).toBeNull();
  });
});
