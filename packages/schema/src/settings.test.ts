import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_URL_TEMPLATE,
  effectivePostsPage,
  FRONT_PAGE_INDEX,
  formatCoordinate,
  MAX_SOCIAL_LINKS,
  MapUrlTemplateSchema,
  mapUrl,
  readingIssues,
  SiteSettingsSchema,
  SocialLinkSchema,
  TimeZoneSchema,
} from "./settings.ts";

const PAGE = "01900000-0000-7000-8000-000000000001";
const OTHER = "01900000-0000-7000-8000-000000000002";

describe("The site's time zone", () => {
  it("accepts an IANA name or UTC, kept as written", () => {
    for (const name of ["UTC", "America/Caracas", "Asia/Kolkata", "Europe/Kyiv", "Etc/GMT+4"]) {
      expect(TimeZoneSchema.parse(name)).toBe(name);
    }
  });

  it("refuses an unknown zone, another case, an offset or a bare abbreviation", () => {
    for (const name of ["", "Mars/Base", "america/caracas", "+02:00", "GMT", "EST"]) {
      expect(TimeZoneSchema.safeParse(name).success).toBe(false);
    }
  });
});

describe("Reading settings", () => {
  const shape = SiteSettingsSchema.shape;

  it("accept the posts' index or a page as front page, and listings of 1 to 100", () => {
    expect(shape["reading.frontPage"].parse(FRONT_PAGE_INDEX)).toBe("posts");
    expect(shape["reading.frontPage"].parse(PAGE)).toBe(PAGE);
    expect(shape["reading.frontPage"].safeParse("").success).toBe(false);
    expect(shape["reading.postsPage"].parse(null)).toBeNull();
    expect(shape["reading.perPage"].parse(10)).toBe(10);
    for (const invalid of [0, 101, 2.5]) {
      expect(shape["reading.perPage"].safeParse(invalid).success).toBe(false);
    }
    expect(shape["reading.discourageSearchEngines"].safeParse("yes").success).toBe(false);
  });

  it("refuse the same page as front page and posts page", () => {
    expect(readingIssues({ "reading.frontPage": PAGE, "reading.postsPage": PAGE })).toMatchObject([
      { key: "reading.postsPage", message: expect.stringMatching(/different/) },
    ]);
    expect(readingIssues({ "reading.frontPage": PAGE, "reading.postsPage": OTHER })).toEqual([]);
    expect(readingIssues({ "reading.frontPage": PAGE, "reading.postsPage": null })).toEqual([]);
  });

  it("keep a posts page while the front page shows the posts, and ignore it", () => {
    const reading = { "reading.frontPage": FRONT_PAGE_INDEX, "reading.postsPage": PAGE };
    expect(readingIssues(reading)).toEqual([]);
    expect(effectivePostsPage(reading)).toBeNull();
    expect(effectivePostsPage({ "reading.frontPage": OTHER, "reading.postsPage": PAGE })).toBe(
      PAGE,
    );
    expect(effectivePostsPage({ "reading.frontPage": PAGE, "reading.postsPage": PAGE })).toBeNull();
  });
});

describe("the map link of a location", () => {
  it("accepts an https template with {lat} and {lng} only", () => {
    expect(MapUrlTemplateSchema.safeParse(DEFAULT_MAP_URL_TEMPLATE).success).toBe(true);
    expect(MapUrlTemplateSchema.safeParse("https://maps.example/?q={lat},{lng}&z=15").success).toBe(
      true,
    );
    for (const template of [
      "http://maps.example/?q={lat},{lng}",
      "javascript:alert('{lat}{lng}')",
      "//maps.example/{lat}/{lng}",
      "https://maps.example/{lat}",
      "https://maps.example/{lat}/{lng}/{zoom}",
      "https://maps.example/{lat}/{lng}/{}",
    ]) {
      expect(MapUrlTemplateSchema.safeParse(template).success, template).toBe(false);
    }
  });

  it("replaces the placeholders with numbers of at most 6 decimals, never an exponent", () => {
    expect(mapUrl(DEFAULT_MAP_URL_TEMPLATE, { lat: 40.4168, lng: -3.7038 })).toBe(
      "https://www.openstreetmap.org/?mlat=40.4168&mlon=-3.7038#map=16/40.4168/-3.7038",
    );
    expect(formatCoordinate(1e-7)).toBe("0");
    expect(formatCoordinate(-1e-7)).toBe("0");
    expect(formatCoordinate(12.3456789)).toBe("12.345679");
    expect(formatCoordinate(-180)).toBe("-180");
  });
});

describe("the site's social links (ADR 0058, amended)", () => {
  const social = SiteSettingsSchema.shape["site.social"];
  const issues = (link: unknown) =>
    SocialLinkSchema.safeParse(link).error?.issues.map(
      (issue) => `${issue.path.join(".")}: ${issue.message}`,
    ) ?? [];

  it("takes a network of the closed list and an https: address, in the admin's order", () => {
    const links = [
      { network: "instagram", url: "https://instagram.com/notebook" },
      { network: "whatsapp", url: "https://wa.me/584121234567" },
      { network: "other", url: "https://mastodon.social/@notebook", label: "Mastodon" },
    ];
    expect(social.parse(links)).toEqual(links);
  });

  it.each([
    [{ network: "myspace", url: "https://myspace.com/x" }, "network: Invalid option"],
    [{ network: "x", url: "http://x.com/notebook" }, "url: Use an https: address"],
    [{ network: "x", url: "javascript:alert(1)" }, "url: Use an https: address"],
    [{ network: "other", url: "https://example.org" }, "label: Name this link"],
    [
      { network: "x", url: "https://x.com/n", label: "X" },
      "label: Only a link of another network has a label",
    ],
    [
      { network: "whatsapp", url: "https://example.org/chat" },
      "url: A WhatsApp link is https://wa.me/ and the number",
    ],
  ])("refuses %j", (link, message) => {
    expect(
      issues(link).map((issue) => issue.replace(/: Invalid option.*/, ": Invalid option")),
    ).toContain(message);
  });

  it(`keeps at most ${MAX_SOCIAL_LINKS} links`, () => {
    const link = { network: "x", url: "https://x.com/n" };
    expect(social.safeParse(Array.from({ length: MAX_SOCIAL_LINKS + 1 }, () => link)).success).toBe(
      false,
    );
  });
});
