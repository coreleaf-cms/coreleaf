import { CollectionSchema, emptyValues, type Field } from "@coreleaf/schema";
import { fieldErrors } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { createErrorStore, stablePath } from "./errors.ts";
import { fieldIssues, formIssues } from "./validate.ts";
import { type FormValues, ROW_KEY, toFormValues, toRequestValues } from "./values.ts";

const { fields } = CollectionSchema.parse({
  slug: "listings",
  labels: { singular: "Listing", plural: "Listings" },
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "richText" },
    { name: "price", label: "Price", type: "number", decimals: 2, required: true },
    { name: "rooms", label: "Rooms", type: "number", integer: true, default: 1 },
    { name: "furnished", label: "Furnished", type: "boolean" },
    { name: "listed", label: "Listed", type: "date", mode: "date", required: true },
    {
      name: "kind",
      label: "Kind",
      type: "select",
      required: true,
      options: [
        { value: "sale", label: "Sale" },
        { value: "rent", label: "Rent" },
      ],
    },
    { name: "agent", label: "Agent", type: "relation", to: "agents" },
    { name: "photos", label: "Photos", type: "media", multiple: true },
    {
      name: "roomsList",
      label: "Rooms list",
      type: "group",
      multiple: true,
      fields: [
        { name: "name", label: "Name", type: "text", required: true },
        { name: "picture", label: "Picture", type: "media" },
      ],
    },
  ],
}) as { fields: Field[] };

const read = (values: Record<string, unknown>, name: string): unknown => values[name];

const document = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "A bright flat" }] }],
};

describe("the values of a generated form", () => {
  it("start from the defaults the server applies, and null elsewhere", () => {
    const values = toRequestValues(fields, toFormValues(fields, emptyValues(fields)));
    expect(values).toEqual({
      title: null,
      body: null,
      price: null,
      rooms: 1,
      furnished: null,
      listed: null,
      kind: null,
      agent: null,
      photos: [],
      roomsList: [],
    });
  });

  it("send null for every empty value, text included", () => {
    const form = toFormValues(fields, emptyValues(fields));
    const sent = toRequestValues(fields, {
      ...form,
      title: "",
      price: "",
      listed: "",
      kind: "",
      agent: "",
      photos: ["", "m1"],
    });
    expect(sent).toMatchObject({ title: null, price: null, listed: null, kind: null, agent: null });
    expect(read(sent, "photos")).toEqual(["m1"]);
  });

  it("give every row a stable key and never send it", () => {
    const form = toFormValues(fields, {
      roomsList: [{ name: "Kitchen" }, { name: "Bedroom" }],
    });
    const rows = read(form, "roomsList") as FormValues[];
    expect(rows.map((row) => typeof row[ROW_KEY])).toEqual(["string", "string"]);
    expect(rows[0]?.[ROW_KEY]).not.toBe(rows[1]?.[ROW_KEY]);
    expect(read(toRequestValues(fields, form), "roomsList")).toEqual([
      { name: "Kitchen", picture: null },
      { name: "Bedroom", picture: null },
    ]);
  });

  it("keep a rich text document identical while other fields change", () => {
    const stored = { title: "Flat", body: structuredClone(document), kind: "sale" };
    const form = toFormValues(fields, stored);
    const edited = { ...form, title: "Bright flat", price: "120000.00" };
    expect(read(toRequestValues(fields, edited), "body")).toStrictEqual(document);
  });

  it("keep values the form does not offer, until the user removes them", () => {
    const form = toFormValues(fields, { kind: "auction", agent: "a-deleted-entry" });
    expect(toRequestValues(fields, form)).toMatchObject({
      kind: "auction",
      agent: "a-deleted-entry",
    });
  });
});

describe("the form's own check", () => {
  it("finds one issue for each required field of an empty form, in publish mode", () => {
    const values = toRequestValues(fields, toFormValues(fields, emptyValues(fields)));
    const issues = formIssues(fields, "publish", values);
    expect(issues.map((issue) => [issue.path.join("."), issue.code])).toEqual([
      ["body.values.title", "required"],
      ["body.values.price", "required"],
      ["body.values.listed", "required"],
      ["body.values.kind", "required"],
    ]);
    expect(formIssues(fields, "draft", values)).toEqual([]);
  });

  it("checks one field on its own", () => {
    const values = { title: null, price: "12.345", kind: null };
    expect(fieldIssues(fields[2] as Field, "draft", values)).toEqual([
      expect.objectContaining({ path: ["body", "values", "price"], code: "decimal" }),
    ]);
  });

  it("locates issues like the server, for one mapper", () => {
    const issues = formIssues(fields, "publish", {
      title: null,
      price: "1",
      listed: "2026-12-05",
      kind: "sale",
    });
    expect(Object.keys(fieldErrors(issues).fields)).toEqual(["values.title"]);
  });
});

describe("errors by stable path", () => {
  const form = toFormValues(fields, {
    photos: ["m1", "m2"],
    roomsList: [{ name: "A" }, { name: "" }, { name: "C" }],
  });
  const rows = read(form, "roomsList") as FormValues[];
  const key = (i: number) => String(rows[i]?.[ROW_KEY]);

  it("name rows by their key, and lists of plain values by the field", () => {
    expect(stablePath("values.roomsList.1.name", form)).toBe(`values.roomsList.${key(1)}.name`);
    expect(stablePath("values.photos.1", form)).toBe("values.photos");
    expect(stablePath("slug", form)).toBe("slug");
    // The nodes of a document have no row key: their index stays.
    const body = { type: "doc", content: [{ type: "paragraph" }, { type: "image", attrs: {} }] };
    expect(stablePath("values.body.content.1.attrs.alt", { ...form, body })).toBe(
      "values.body.content.1.attrs.alt",
    );
  });

  it("stay with their row when rows move", () => {
    const store = createErrorStore();
    const issues = [
      { path: ["body", "values", "roomsList", 1, "name"], message: "x", code: "required" },
    ];
    store.setAll(fieldErrors(issues), form);
    const moved = { ...form, roomsList: [rows[1], rows[0], rows[2]] };
    // Nothing to move: the row is found by its key, at any position.
    expect(store.field(`values.roomsList.${key(1)}.name`)).toEqual([
      { code: "required", message: "x" },
    ]);
    expect(stablePath("values.roomsList.0.name", moved)).toBe(`values.roomsList.${key(1)}.name`);
  });

  it("replace only the errors of the field checked on blur", () => {
    const store = createErrorStore();
    store.setAll(
      fieldErrors([
        { path: ["body", "values", "title"], message: "x", code: "required" },
        { path: ["body", "values", "roomsList", 0, "name"], message: "x", code: "required" },
      ]),
      form,
    );
    store.setWithin("values.roomsList", fieldErrors([]), form);
    expect(store.paths()).toEqual(["values.title"]);
    store.clear("values.title");
    expect(store.paths()).toEqual([]);
  });
});

describe("url, email and location in the form", () => {
  const { fields: placeFields } = CollectionSchema.parse({
    slug: "places",
    labels: { singular: "Place", plural: "Places" },
    fields: [
      { name: "website", label: "Website", type: "url" },
      { name: "contact", label: "Contact", type: "email" },
      { name: "venue", label: "Venue", type: "location", required: true },
    ],
  });

  it("sends an empty location as null, and a partial one whole, for the server to point out", () => {
    expect(
      toRequestValues(placeFields, { venue: { lat: null, lng: null, address: "" } })["venue"],
    ).toBeNull();
    expect(toRequestValues(placeFields, { venue: { address: "Sol" } })["venue"]).toEqual({
      lat: null,
      lng: null,
      address: "Sol",
    });
    expect(
      toRequestValues(placeFields, { venue: { lat: 40.4, lng: -3.7, address: " " } })["venue"],
    ).toEqual({ lat: 40.4, lng: -3.7, address: null });
  });

  it("locates a missing coordinate on the field itself", () => {
    const sent = toRequestValues(placeFields, {
      website: "javascript:alert(1)",
      contact: "ana@",
      venue: { address: "Sol" },
    });
    const issues = formIssues(placeFields, "draft", sent);
    expect(issues.map((issue) => [issue.path.join("."), issue.code])).toEqual([
      ["body.values.website", "url_invalid"],
      ["body.values.contact", "invalid_format"],
      ["body.values.venue", "location_incomplete"],
    ]);
  });
});
