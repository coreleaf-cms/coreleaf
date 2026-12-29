# @coreleaf/schema

Zod contracts for the CMS. Types are inferred from the schemas; nothing is written twice.

| Module          | Contracts                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `document.ts`   | Content document (ProseMirror-compatible JSON) and the node/mark registry with content expressions (ADR 0002) |
| `collection.ts` | Collections, the ten field types and `collectionToEntrySchema()` with `draft` and `publish` modes (ADR 0003)  |
| `singleton.ts`  | Singletons and `singletonToSchema()`                                                                          |
| `taxonomy.ts`   | Taxonomies, flat or hierarchical                                                                              |
| `entry.ts`      | Entry statuses and the validation mode for each one                                                           |
| `capability.ts` | User capabilities and roles (ADR 0009)                                                                        |
| `naming.ts`     | Identifier limits and the camelCase → snake_case mapping shared with `@coreleaf/db` (ADR 0007)                |
| `manifest.ts`   | Plugin and theme manifests (ADR 0004)                                                                         |
| `product.ts`    | `PRODUCT_NAME`, the only place the product name appears in code                                               |

`src/__fixtures__/` holds real pages expressed with these contracts (test data only, not built).
