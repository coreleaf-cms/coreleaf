import { ConflictError } from "@coreleaf/core";
import { api, type SampleContentResponse } from "@coreleaf/sdk";
import type { RouteRegistry } from "../http/registry.ts";
import type { SampleContent } from "../sample-content.ts";

const NONE: SampleContentResponse = {
  available: false,
  status: "none",
  error: null,
  problems: [],
  undoError: null,
  empty: false,
};

/** The sample content in System (ADR 0063): its state, "Retry" and "Discard". */
export function sampleContentRoutes(
  routes: RouteRegistry,
  sampleContent: SampleContent | undefined,
): void {
  routes.implement(api.system.sampleContent.status, {
    access: { capability: "settings:manage" },
    async handler() {
      return sampleContent === undefined ? NONE : sampleContent.status();
    },
  });

  routes.implement(api.system.sampleContent.retry, {
    access: { capability: "settings:manage" },
    async handler({ actor }) {
      const current = sampleContent === undefined ? NONE : await sampleContent.status();
      if (sampleContent === undefined || current.status !== "failed") {
        throw new ConflictError("Only a failed load of the sample content can be retried");
      }
      if (!current.empty) {
        throw new ConflictError(
          "The site is not empty any more: sample content loads only on a site without entries, terms or media",
        );
      }
      await sampleContent.start({ actor });
      return sampleContent.status();
    },
  });

  routes.implement(api.system.sampleContent.discard, {
    access: { capability: "settings:manage" },
    async handler() {
      return sampleContent === undefined ? NONE : sampleContent.discard();
    },
  });
}
