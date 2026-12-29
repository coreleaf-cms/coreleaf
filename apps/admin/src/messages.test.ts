import { catalogProblems } from "@coreleaf/admin-ui";
import { describe, expect, it } from "vitest";
import english from "./messages/en.ts";
import spanish from "./messages/es.ts";
import { pluginMessages } from "./plugin-messages.ts";
import { definitionMessages } from "./settings/definition-messages.ts";
import { formDropMessages } from "./settings/form-drop-messages.ts";
import { noticeMessages } from "./settings/notice-messages.ts";
import { uploadMessages } from "./settings/upload-messages.ts";

describe("core messages", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(catalogProblems(english, spanish)).toEqual([]);
  });
});

describe("plugin messages", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(catalogProblems(pluginMessages.catalogs.en, pluginMessages.catalogs.es ?? {})).toEqual(
      [],
    );
  });
});

describe("upload messages", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(catalogProblems(uploadMessages.catalogs.en, uploadMessages.catalogs.es ?? {})).toEqual(
      [],
    );
  });
});

describe("form drop messages", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(
      catalogProblems(formDropMessages.catalogs.en, formDropMessages.catalogs.es ?? {}),
    ).toEqual([]);
  });
});

describe("notice messages", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(catalogProblems(noticeMessages.catalogs.en, noticeMessages.catalogs.es ?? {})).toEqual(
      [],
    );
  });
});

describe("definition messages", () => {
  it("has the same keys and parameters in Spanish as in English", () => {
    expect(
      catalogProblems(definitionMessages.catalogs.en, definitionMessages.catalogs.es ?? {}),
    ).toEqual([]);
  });
});
