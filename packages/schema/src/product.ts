/**
 * Product name shown to people (admin UI, README, docs).
 *
 * Final since 2026-12-04 (ADR 0011). This constant is the only place in code
 * where the name may appear; identifiers, tables, env vars, headers and routes
 * use the neutral "cms" instead.
 */
export const PRODUCT_NAME = "CoreLeaf";
