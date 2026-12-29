import { NotFoundError, type UsersService } from "@coreleaf/core";
import type { Author } from "@coreleaf/sdk";

/** Resolves user ids to public profiles, once per id within a request. */
export function profileResolver(users: UsersService) {
  const cache = new Map<string, Promise<Author>>();
  return (id: string | null): Promise<Author> => {
    if (id === null) return Promise.resolve(null);
    let profile = cache.get(id);
    if (profile === undefined) {
      profile = users.publicProfile(id).catch((error: unknown) => {
        if (error instanceof NotFoundError) return null;
        throw error;
      });
      cache.set(id, profile);
    }
    return profile;
  };
}
