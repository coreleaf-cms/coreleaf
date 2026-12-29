import type { ContentNode } from "../document.ts";
import { doc, h, link, node, p } from "./build.ts";

/**
 * A festival's hotels page built with Gutenberg (what the WordPress importer
 * will produce). The hotel grid is structured data laid out with columns; a
 * site built on this CMS would rather use a `hotels` collection. Gutenberg
 * block names are kebab-case (`festival/rate-banner`); the importer maps them
 * to camelCase.
 */

const centered = (level: number, text: string): ContentNode =>
  node("heading", { level, textAlign: "center" }, text);

const hotel = (image: string, name: string, address: string, ...venues: string[]) =>
  node(
    "column",
    undefined,
    node("image", { media: image, alt: "", size: "large" }),
    h(6, name),
    p(address),
    ...venues.map((v) => p(v)),
  );

export const eventHotels = {
  title: "Hotels",
  body: doc(
    node("festival/rateBanner"),
    node(
      "group",
      undefined,
      centered(2, "Hotels near the venues"),
      node("paragraph", { textAlign: "center" }, "Hotel rates for festival attendees."),
      node(
        "buttons",
        { align: "center" },
        node(
          "button",
          { href: "/badges/", variant: "primary" },
          "Register to get the attendee rate",
        ),
        node("button", { href: "/hotels/book/", variant: "secondary" }, "Book at the regular rate"),
      ),
    ),
    centered(3, "Stay close to the talks"),
    node(
      "heading",
      { level: 6, textAlign: "center" },
      "Some hotels are also venues. Find them ",
      link("here", "/venues/"),
      ".",
    ),
    node(
      "columns",
      undefined,
      hotel("media-festival-hotel-1", "River Hotel", "1 River Street"),
      hotel("media-festival-hotel-2", "Park Hotel", "2 Park Avenue", "Talks", "Expo"),
      hotel("media-festival-hotel-3", "Grand Hotel", "3 Main Street", "Talks", "Keynotes"),
    ),
    node("image", { media: "media-festival-map", alt: "Map of the city center", size: "full" }),
    h(2, "More about hotels"),
    node(
      "bulletList",
      undefined,
      node(
        "listItem",
        undefined,
        p(link("Booking rules", "/hotels/policies/"), " – booking fine print."),
      ),
      node(
        "listItem",
        undefined,
        p(link("Questions about rooms", "/hotels/faq/"), " – common questions."),
      ),
    ),
  ),
};
