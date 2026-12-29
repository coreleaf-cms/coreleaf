import { describe, expect, it } from "vitest";
import { type EntryState, entryActions, trashActions } from "./actions.ts";
import { can } from "./can.ts";

const keys = (...args: Parameters<typeof entryActions>) => entryActions(...args).map((a) => a.key);
const state = (status: EntryState["status"], ownedByMe = true, trashed = false): EntryState => ({
  status,
  ownedByMe,
  trashed,
});

const editor = [
  "content:create",
  "content:edit",
  "content:edit_others",
  "content:publish",
  "content:delete",
  "content:delete_others",
];
const contributor = ["content:create", "content:edit", "content:delete"];

describe("the save buttons of an entry", () => {
  it("let a contributor submit for review, never publish", () => {
    expect(keys(contributor, "posts", null)).toEqual(["saveDraft", "submitReview"]);
    expect(keys(contributor, "posts", state("draft"))).toEqual(["saveDraft", "submitReview"]);
    expect(entryActions(contributor, "posts", null)[1]).toEqual({
      key: "submitReview",
      status: "review",
      mode: "draft",
    });
  });

  it("let a publisher publish, or return an entry in review to draft", () => {
    expect(keys(editor, "posts", null)).toEqual(["saveDraft", "publish"]);
    expect(keys(editor, "posts", state("review", false))).toEqual([
      "save",
      "returnToDraft",
      "publish",
    ]);
    expect(keys(contributor, "posts", state("review"))).toEqual(["save", "returnToDraft"]);
  });

  it("check live entries in publish mode, and let only publishers unpublish", () => {
    expect(entryActions(editor, "posts", state("published", false))).toEqual([
      { key: "update", mode: "publish" },
      { key: "unpublish", status: "draft", mode: "draft" },
    ]);
    expect(keys(contributor, "posts", state("published"))).toEqual([]);
  });

  it("need edit_others for someone else's entry, and offer nothing in the trash", () => {
    expect(keys(contributor, "posts", state("review", false))).toEqual([]);
    expect(keys(editor, "posts", state("draft", true, true))).toEqual([]);
  });

  it("read capabilities scoped to a collection", () => {
    expect(can(["content:publish:pages"], "content:publish", "pages")).toBe(true);
    expect(can(["content:publish:pages"], "content:publish", "posts")).toBe(false);
  });
});

describe("trash, restore and delete for good", () => {
  it("follow the delete capabilities, and publishing for live entries", () => {
    expect(trashActions(contributor, "posts", state("draft"))).toEqual({
      trash: true,
      restore: false,
      deletePermanently: false,
    });
    expect(trashActions(contributor, "posts", state("draft", false)).trash).toBe(false);
    expect(trashActions(contributor, "posts", state("published")).trash).toBe(false);
    expect(trashActions(editor, "posts", state("published", false)).trash).toBe(true);
    expect(trashActions(editor, "posts", state("draft", false, true))).toEqual({
      trash: false,
      restore: true,
      deletePermanently: true,
    });
  });
});
