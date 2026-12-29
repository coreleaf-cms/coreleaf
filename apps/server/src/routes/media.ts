import {
  type Actor,
  ConflictError,
  contentDisposition,
  type EntriesService,
  type Media,
  MediaInUseError,
  type MediaService,
  type SchemaRegistry,
  type UsersService,
  ValidationError,
  webStreamOf,
} from "@coreleaf/core";
import { resolveSlugSource } from "@coreleaf/schema";
import { api, type MediaInUseDetails, type MediaResponse } from "@coreleaf/sdk";
import { pageOf } from "../http/pagination.ts";
import type { RouteRegistry } from "../http/registry.ts";
import { profileResolver } from "./profiles.ts";

/** Where files are served: `/media/<storage key>` (a reserved prefix, ADR 0017). */
export const MEDIA_PREFIX = "/media/";

/** Security headers of every response under `/media/` (ADR 0017). */
export const MEDIA_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

/** The media type of an upload: its `Content-Type`, without parameters. */
function mimeOf(header: string | undefined): string {
  const mime = header?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime === "") {
    throw ValidationError.at(["mime"], "Send the file's type as Content-Type");
  }
  return mime;
}

/** Media library and public files (ADR 0015, ADR 0017). */
/**
 * A media item as the API answers it: its URL, its variants and its author as
 * a public profile. Plugins' `media` gives the same shape.
 */
export function mediaResponder({ media, users }: { media: MediaService; users: UsersService }) {
  // The recipe of the variants is the core's bookkeeping (ADR 0023, amended), not the API's.
  return async (
    { variantsRecipe: _recipe, ...item }: Media,
    author = profileResolver(users),
  ): Promise<MediaResponse> => ({
    ...item,
    url: media.urlOf({ ...item, variantsRecipe: _recipe }),
    variants: media.publicOf({ ...item, variantsRecipe: _recipe }).variants,
    createdBy: await author(item.createdBy),
  });
}

export function mediaRoutes(
  routes: RouteRegistry,
  {
    media,
    users,
    entries,
    registry,
  }: {
    media: MediaService;
    users: UsersService;
    entries: EntriesService;
    registry: SchemaRegistry;
  },
): void {
  /**
   * The references of media in use, with each entry's name and status as the
   * actor can see them (`null` when it cannot), for the admin to link them.
   */
  async function describe(error: MediaInUseError, actor: Actor): Promise<ConflictError> {
    const described: MediaInUseDetails["references"]["entries"] = await Promise.all(
      error.references.entries.map(async (reference) => {
        try {
          const entry = await entries.get(reference.collection, reference.id, { actor });
          const definition = registry.collections.get(reference.collection)?.collection;
          const source = definition === undefined ? null : resolveSlugSource(definition);
          const named = source === null ? undefined : entry.values[source];
          const title = typeof named === "string" && named.trim() !== "" ? named : entry.slug;
          return { ...reference, title, status: entry.status };
        } catch {
          return { ...reference, title: null, status: null };
        }
      }),
    );
    const details: MediaInUseDetails = {
      references: {
        entries: described,
        singletons: error.references.singletons,
        settings: error.references.settings,
      },
    };
    return new ConflictError(error.message, [], details);
  }

  const respond = mediaResponder({ media, users });

  routes.implement(api.media.list, {
    access: "session",
    async handler({ query, actor }) {
      const { q, ...filters } = query;
      const result = await media.list({ ...filters, search: q }, { actor });
      const author = profileResolver(users);
      const items = await Promise.all(result.items.map((item) => respond(item, author)));
      return pageOf({ items, total: result.total }, query);
    },
  });

  routes.implement(api.media.upload, {
    access: "session",
    input: {
      keys: {
        filename: ["query", "filename"],
        alt: ["query", "alt"],
        mime: ["header", "content-type"],
        body: ["body"],
      },
    },
    handler: async ({ query, body, actor, c }) =>
      respond(
        await media.upload(
          {
            filename: query.filename,
            alt: query.alt,
            mime: mimeOf(c.req.header("content-type")),
            body,
          },
          { actor },
        ),
      ),
  });

  routes.implement(api.media.get, {
    access: "session",
    handler: async ({ params, actor }) => respond(await media.get(params.id, { actor })),
  });

  routes.implement(api.media.update, {
    access: "session",
    handler: async ({ params, body, actor }) =>
      respond(await media.updateAlt(params.id, body.alt, { actor })),
  });

  routes.implement(api.media.delete, {
    access: "session",
    async handler({ params, actor }) {
      try {
        await media.delete(params.id, { actor });
      } catch (error) {
        throw error instanceof MediaInUseError ? await describe(error, actor) : error;
      }
      return undefined;
    },
  });

  routes.add({
    method: "GET",
    path: `${MEDIA_PREFIX}*`,
    summary: "A media file, by the storage key in its URL",
    access: "public",
    response: { kind: "file", description: "The file, with its type and security headers" },
    async handler({ c }) {
      const key = decodeURIComponent(c.req.path.slice(MEDIA_PREFIX.length));
      const { body, size, mime, filename, disposition } = await media.serve(key);
      return new Response(webStreamOf(body), {
        headers: {
          ...MEDIA_HEADERS,
          // A variant's own type: WebP, whatever the original's (ADR 0023, amended).
          "content-type": mime,
          "content-length": String(size),
          "content-disposition": contentDisposition(disposition, filename),
          // The key holds a UUID: the content under a URL never changes.
          "cache-control": "public, max-age=31536000, immutable",
        },
      });
    },
  });
}
