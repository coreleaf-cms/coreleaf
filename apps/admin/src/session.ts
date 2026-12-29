import { ApiError, api, type MeResponse } from "@coreleaf/sdk";
import { queryOptions } from "@tanstack/react-query";
import { cms } from "./client.ts";

export type Me = MeResponse;

/** The signed-in user, or `null` when there is no session. */
export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async (): Promise<Me | null> => {
    try {
      return await cms.request(api.me);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
  staleTime: 60_000,
});

export async function signIn(email: string, password: string): Promise<void> {
  await cms.auth.signIn({ email, password });
}

export async function signOut(): Promise<void> {
  await cms.auth.signOut();
}
