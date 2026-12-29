/**
 * The template hierarchy (phase 3, Q5; ADR 0027): what a path resolved to
 * becomes an ordered list of template names, and the first one the theme has
 * is used. A pure function: no request, no database, no theme code.
 *
 * No template name is ever built from a slug (`single-{collection}-{slug}`,
 * `page-{slug}`): a renamed entry would lose its template without notice.
 * Named templates, chosen per entry, cover that need.
 */

/** What the pipeline resolved a public path to. */
export type TemplateTarget =
  /**
   * An entry of any collection; `template` is its named template, and
   * `templates` the hierarchy its collection declares (ADR 0046).
   */
  | {
      readonly kind: "entry";
      readonly collection: string;
      readonly slug: string;
      readonly template: string | null;
      readonly templates: "page" | "single";
    }
  /** `/` showing a chosen entry (the Reading settings), of a collection with `frontPage`. */
  | {
      readonly kind: "front-page";
      readonly shows: "page";
      readonly collection: string;
      readonly slug: string;
      readonly template: string | null;
      readonly templates: "page" | "single";
    }
  /** `/` showing the site's index: the collection with the `index` role (ADR 0046). */
  | { readonly kind: "front-page"; readonly shows: "index" }
  /** The entry chosen as posts page: it shows the site's index; its own template is ignored. */
  | { readonly kind: "index-page" }
  | { readonly kind: "archive"; readonly collection: string }
  | { readonly kind: "term"; readonly taxonomy: string; readonly slug: string }
  | { readonly kind: "not-found" };

/** A template to try: one of the hierarchy, or a named template of a collection. */
export type TemplateCandidate =
  | { readonly kind: "hierarchy"; readonly name: string }
  | { readonly kind: "named"; readonly collection: string; readonly name: string };

/** What a theme has, as its static manifest declares it (ADR 0026). */
export interface ThemeTemplates {
  hasTemplate(name: string): boolean;
  hasNamedTemplate(collection: string, name: string): boolean;
}

const hierarchy = (...names: string[]): TemplateCandidate[] =>
  names.map((name) => ({ kind: "hierarchy", name }));

const named = (collection: string, template: string | null): TemplateCandidate[] =>
  template === null ? [] : [{ kind: "named", collection, name: template }];

/** The hierarchy of an entry, after its named template: as its collection declares. */
const entryHierarchy = (collection: string, templates: "page" | "single") =>
  templates === "page"
    ? hierarchy("page", "index")
    : hierarchy(`single-${collection}`, "single", "index");

/** Every template to try for `target`, in order; `index` is always last. */
export function templateHierarchy(target: TemplateTarget): TemplateCandidate[] {
  switch (target.kind) {
    case "entry":
      return [
        ...named(target.collection, target.template),
        ...entryHierarchy(target.collection, target.templates),
      ];
    case "front-page":
      // As in WordPress, `front-page` wins over the entry's own template.
      return target.shows === "page"
        ? [
            ...hierarchy("front-page"),
            ...named(target.collection, target.template),
            ...entryHierarchy(target.collection, target.templates),
          ]
        : hierarchy("front-page", "home", "archive", "index");
    case "index-page":
      return hierarchy("home", "archive", "index");
    case "archive":
      return hierarchy(`archive-${target.collection}`, "archive", "index");
    case "term":
      return hierarchy(`taxonomy-${target.taxonomy}`, "taxonomy", "archive", "index");
    case "not-found":
      return hierarchy("404", "index");
  }
}

export interface SelectedTemplate {
  readonly template: TemplateCandidate;
  /**
   * The entry names a template the active theme does not offer: the entry
   * form shows "Template not offered by the active theme". Only for the
   * admin; visitors never see it.
   */
  readonly templateMissing: boolean;
}

/** The first template of the hierarchy the theme has; `null` when it has none (no `index`). */
export function selectTemplate(
  target: TemplateTarget,
  theme: ThemeTemplates,
): SelectedTemplate | null {
  const has = (candidate: TemplateCandidate) =>
    candidate.kind === "named"
      ? theme.hasNamedTemplate(candidate.collection, candidate.name)
      : theme.hasTemplate(candidate.name);
  const candidates = templateHierarchy(target);
  const missing = candidates.some((candidate) => candidate.kind === "named" && !has(candidate));
  const template = candidates.find(has);
  return template === undefined ? null : { template, templateMissing: missing };
}
