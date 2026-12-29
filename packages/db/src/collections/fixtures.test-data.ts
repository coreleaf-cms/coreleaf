import type { CollectionInput, SingletonInput } from "@coreleaf/schema";

const options = [
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
];

/** One field of every type and storage shape (ADR 0003). */
export const everyField = {
  slug: "every-field",
  labels: { singular: "Item", plural: "Items" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "richText" },
    { name: "ratio", label: "Ratio", type: "number" },
    { name: "stock", label: "Stock", type: "number", integer: true },
    { name: "price", label: "Price", type: "number", decimals: 2 },
    { name: "featured", label: "Featured", type: "boolean" },
    { name: "birthday", label: "Birthday", type: "date", mode: "date" },
    { name: "startsAt", label: "Starts at", type: "date" },
    { name: "color", label: "Color", type: "select", options },
    { name: "colors", label: "Colors", type: "select", options, multiple: true },
    { name: "writer", label: "Writer", type: "relation", to: "every-field" },
    { name: "related", label: "Related", type: "relation", to: "every-field", multiple: true },
    { name: "cover", label: "Cover", type: "media" },
    { name: "gallery", label: "Gallery", type: "media", multiple: true },
    { name: "size", label: "Size", type: "term", taxonomy: "sizes" },
    { name: "tags", label: "Tags", type: "term", taxonomy: "tags", multiple: true },
    { name: "website", label: "Website", type: "url" },
    { name: "contact", label: "Contact", type: "email" },
    { name: "venue", label: "Venue", type: "location" },
    {
      name: "seo",
      label: "SEO",
      type: "group",
      fields: [
        { name: "metaTitle", label: "Meta title", type: "text" },
        { name: "image", label: "Image", type: "media" },
        { name: "robots", label: "Robots", type: "select", options, multiple: true },
        { name: "place", label: "Place", type: "location" },
      ],
    },
    {
      name: "variants",
      label: "Variants",
      type: "group",
      multiple: true,
      fields: [
        { name: "size", label: "Size", type: "term", taxonomy: "sizes" },
        { name: "price", label: "Price", type: "number", decimals: 2 },
        { name: "colors", label: "Colors", type: "select", options, multiple: true },
        { name: "pickup", label: "Pickup", type: "location" },
      ],
    },
  ],
} satisfies CollectionInput;

export const storeInfo = {
  slug: "store-info",
  label: "Store info",
  fields: [
    { name: "phone", label: "Phone", type: "text" },
    { name: "logo", label: "Logo", type: "media" },
    {
      name: "hours",
      label: "Hours",
      type: "group",
      multiple: true,
      fields: [{ name: "day", label: "Day", type: "text" }],
    },
    { name: "socials", label: "Socials", type: "select", options, multiple: true },
  ],
} satisfies SingletonInput;
