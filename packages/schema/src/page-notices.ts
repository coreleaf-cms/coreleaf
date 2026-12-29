/**
 * What the public render works around on a page (ADR 0027), counted per code
 * and subject: a media item that is gone, a field given to `richText` that is
 * not rich text, a query cut to its limit or sorted another way, a paginated
 * query on a listing route, a query's filter the collection does not offer, where the listing owns `?page`, a theme setting's
 * stored value its theme's version no longer accepts (ADR 0058), a plugin's
 * block on its fallback, or a personal block in the layout's content that
 * keeps every page out of the cache (ADR 0036, amended).
 */
export const PAGE_NOTICE_CODES = [
  "media_missing",
  "not_rich_text",
  "limit_cut",
  "order_unavailable",
  "filter_unavailable",
  "paginate_ignored",
  "island_props_invalid",
  "island_props_too_large",
  "theme_setting_ignored",
  "block_fallback",
  "block_private_layout",
] as const;
export type PageNoticeCode = (typeof PAGE_NOTICE_CODES)[number];
