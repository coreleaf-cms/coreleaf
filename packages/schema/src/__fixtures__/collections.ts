import type { CollectionInput } from "../collection.ts";
import type { SingletonInput } from "../singleton.ts";
import type { TaxonomyInput } from "../taxonomy.ts";

/** Built-in collections and a product collection, as real sites need them. */

export const pages = {
  slug: "pages",
  labels: { singular: "Page", plural: "Pages" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true, maxLength: 200 },
    { name: "body", label: "Body", type: "richText" },
    { name: "featuredImage", label: "Featured image", type: "media", accept: ["image/*"] },
    {
      name: "seo",
      label: "SEO",
      type: "group",
      fields: [
        { name: "title", label: "Title", type: "text", maxLength: 70 },
        { name: "description", label: "Description", type: "text", maxLength: 160 },
      ],
    },
  ],
  routing: { pattern: "/:path" },
  supports: { revisions: true, drafts: true, hierarchical: true, taxonomies: [] },
} satisfies CollectionInput;

export const posts = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true, maxLength: 200 },
    { name: "excerpt", label: "Excerpt", type: "text", maxLength: 300 },
    { name: "featuredImage", label: "Featured image", type: "media", accept: ["image/*"] },
    { name: "body", label: "Body", type: "richText" },
  ],
  routing: { pattern: "/:slug" },
  supports: { revisions: true, drafts: true, taxonomies: ["categories", "tags"] },
} satisfies CollectionInput;

export const products = {
  slug: "products",
  labels: { singular: "Product", plural: "Products" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "shortDescription", label: "Short description", type: "richText" },
    { name: "description", label: "Description", type: "richText" },
    { name: "price", label: "Price", type: "number", decimals: 2, min: 0, required: true },
    { name: "salePrice", label: "Sale price", type: "number", decimals: 2, min: 0 },
    { name: "sku", label: "SKU", type: "text", maxLength: 64 },
    { name: "stock", label: "Stock", type: "number", integer: true, min: 0 },
    {
      name: "gallery",
      label: "Gallery",
      type: "media",
      multiple: true,
      accept: ["image/*"],
    },
    {
      name: "variants",
      label: "Variants",
      type: "group",
      multiple: true,
      fields: [
        { name: "size", label: "Size", type: "term", taxonomy: "sizes", required: true },
        { name: "price", label: "Price", type: "number", decimals: 2, min: 0 },
        { name: "sku", label: "SKU", type: "text", maxLength: 64 },
        { name: "stock", label: "Stock", type: "number", integer: true, min: 0 },
        { name: "image", label: "Image", type: "media", accept: ["image/*"] },
      ],
    },
    {
      name: "related",
      label: "Related products",
      type: "relation",
      to: "products",
      multiple: true,
    },
  ],
  routing: { pattern: "/producto/:slug" },
  supports: { revisions: true, drafts: true, taxonomies: ["product-categories"] },
} satisfies CollectionInput;

export const taxonomies = [
  {
    slug: "categories",
    labels: { singular: "Category", plural: "Categories" },
    hierarchical: true,
  },
  { slug: "tags", labels: { singular: "Tag", plural: "Tags" } },
  {
    slug: "product-categories",
    labels: { singular: "Product category", plural: "Product categories" },
    hierarchical: true,
  },
  { slug: "sizes", labels: { singular: "Size", plural: "Sizes" } },
] satisfies TaxonomyInput[];

/** The shop's contact details, shown on the contact page and in the footer. */
export const storeInfo = {
  slug: "store-info",
  label: "Store information",
  description: "Address, opening hours and contact details",
  fields: [
    { name: "address", label: "Address", type: "text", required: true },
    { name: "openingHours", label: "Opening hours", type: "text" },
    { name: "email", label: "Email", type: "text", required: true },
    { name: "freeShippingFrom", label: "Free shipping from", type: "number", decimals: 2 },
  ],
} satisfies SingletonInput;
