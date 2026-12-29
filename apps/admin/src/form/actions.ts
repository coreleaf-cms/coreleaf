import { type EntryStatus, PUBLIC_STATUSES, type ValidationMode } from "@coreleaf/schema";

import { can } from "./can.ts";

/** Statuses whose entries only a user with `content:publish` may change (ADR 0009). */
const LIVE: readonly EntryStatus[] = [...PUBLIC_STATUSES, "archived"];

export const isLive = (status: EntryStatus): boolean => LIVE.includes(status);

export type SaveKey =
  | "saveDraft"
  | "save"
  | "submitReview"
  | "returnToDraft"
  | "publish"
  | "update"
  | "unpublish";

/** A button that saves the form, maybe with a new status. */
export interface EntryAction {
  key: SaveKey;
  /** The status sent; none keeps the entry's own. */
  status?: EntryStatus;
  /** How the values are checked before they are sent: as the server will. */
  mode: ValidationMode;
}

export interface EntryState {
  status: EntryStatus;
  ownedByMe: boolean;
  trashed: boolean;
}

const draft = { key: "saveDraft", mode: "draft" } as const;
const publish = { key: "publish", status: "published", mode: "publish" } as const;

/**
 * The save buttons of an entry, following the rules the server applies
 * (ADR 0009); unpublishing, submitting and returning to draft are saves with
 * a status.
 *
 * - Editing needs `content:edit` for one's own entry, `content:edit_others`
 *   for someone else's, and `content:publish` for a live one.
 * - Between `draft` and `review`, anyone who may edit; into or out of a live
 *   status, only with `content:publish`.
 * - Who cannot publish submits for review; who can, publishes.
 */
export function entryActions(
  capabilities: readonly string[],
  collection: string,
  entry: EntryState | null,
): EntryAction[] {
  const has = (capability: string) => can(capabilities, capability, collection);
  const publisher = has("content:publish");
  if (entry === null) {
    if (!has("content:create")) return [];
    return publisher
      ? [{ ...draft, status: "draft" }, publish]
      : [
          { ...draft, status: "draft" },
          { key: "submitReview", status: "review", mode: "draft" },
        ];
  }
  if (entry.trashed) return [];
  if (!has(entry.ownedByMe ? "content:edit" : "content:edit_others")) return [];
  if (isLive(entry.status)) {
    if (!publisher) return [];
    return [
      { key: "update", mode: entry.status === "archived" ? "draft" : "publish" },
      { key: "unpublish", status: "draft", mode: "draft" },
    ];
  }
  if (entry.status === "review") {
    return [
      { key: "save", mode: "draft" },
      { key: "returnToDraft", status: "draft", mode: "draft" },
      ...(publisher ? [publish] : []),
    ];
  }
  return [draft, publisher ? publish : { key: "submitReview", status: "review", mode: "draft" }];
}

export interface TrashActions {
  trash: boolean;
  restore: boolean;
  deletePermanently: boolean;
}

/**
 * Trash, restore and delete for good need `content:delete` for one's own
 * entry and `content:delete_others` for someone else's; trashing a live
 * entry also needs `content:publish`.
 */
export function trashActions(
  capabilities: readonly string[],
  collection: string,
  entry: EntryState,
): TrashActions {
  const has = (capability: string) => can(capabilities, capability, collection);
  const allowed = has(entry.ownedByMe ? "content:delete" : "content:delete_others");
  return {
    trash: allowed && !entry.trashed && (!isLive(entry.status) || has("content:publish")),
    restore: allowed && entry.trashed,
    deletePermanently: allowed && entry.trashed,
  };
}
