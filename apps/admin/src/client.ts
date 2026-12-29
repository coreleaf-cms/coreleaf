import { createClient } from "@coreleaf/sdk";

/** The API, with the admin's cookie session: same origin (ADR 0018, ADR 0021). */
export const cms = createClient();
