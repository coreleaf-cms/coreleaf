// The core's page for a public form it refused, sent without JavaScript
// (ADR 0040): a browser that posted a plain HTML form gets a page, not JSON.
// It lists the problems with the fields' labels, escaped, never the values
// sent; it links the site's stylesheets and one script of the core, and
// carries the public CSP and `no-store`.
import { renderDocument } from "@coreleaf/render";
import { h } from "preact";
import { PUBLIC_SECURITY_HEADERS, publicContentSecurityPolicy } from "./csp.ts";

/** One problem of a refused form: its field, when it is about one, and the check that failed. */
export interface FormProblem {
  /** The field's name, or `null` for the whole form. */
  readonly field: string | null;
  readonly code: string | undefined;
  /** The check's own message, shown when the code has no text of the core's. */
  readonly message: string;
}

/** Why the form was refused: its fields (400), its size (413) or its rate (429). */
export interface FormRefusal {
  readonly status: 400 | 413 | 429;
  readonly problems: readonly FormProblem[];
  /** The fields' labels by name, when the form gives them. */
  readonly labels: Readonly<Record<string, string>>;
  /** The form's page, a path on the site: where the link goes without history. */
  readonly back: string;
}

export interface FormErrorPageOptions {
  /** The site's locale, for the page's language and texts. */
  locale: () => Promise<string>;
  /** The site's stylesheets: the tokens', then the theme's. */
  stylesheets: () => Promise<readonly string[]>;
  /** The core's script that sends the link back in history. */
  script: string;
}

type Text = {
  title: string;
  fields: string;
  tooLarge: string;
  tooMany: string;
  back: string;
  form: string;
  codes: Readonly<Record<string, string>>;
};

const TEXTS: Readonly<Record<"en" | "es", Text>> = {
  en: {
    title: "The form was not sent",
    fields: "Check these fields and send it again:",
    tooLarge: "The form is too large. Shorten what you wrote and send it again.",
    tooMany: "Too many forms were sent from your connection. Wait a moment and send it again.",
    back: "Back to the form",
    form: "The form",
    codes: {
      invalid_type: "Fill in this field.",
      too_small: "It is empty or too short.",
      too_big: "It is too long.",
      invalid_format: "It does not have the right format.",
      invalid_value: "Choose one of the options.",
      unrecognized_keys: "The form sent a field it does not have.",
    },
  },
  es: {
    title: "El formulario no se envió",
    fields: "Revisa estos campos y vuelve a enviarlo:",
    tooLarge: "El formulario es demasiado grande. Acorta lo que escribiste y vuelve a enviarlo.",
    tooMany:
      "Se enviaron demasiados formularios desde tu conexión. Espera un momento y vuelve a enviarlo.",
    back: "Volver al formulario",
    form: "El formulario",
    codes: {
      invalid_type: "Completa este campo.",
      too_small: "Está vacío o es demasiado corto.",
      too_big: "Es demasiado largo.",
      invalid_format: "No tiene el formato correcto.",
      invalid_value: "Elige una de las opciones.",
      unrecognized_keys: "El formulario envió un campo que no tiene.",
    },
  },
};

/** The texts of a locale by its base language: English when there are none. */
export function formErrorTexts(locale: string): Text {
  const base = locale.split("-")[0]?.toLowerCase();
  return base === "es" ? TEXTS.es : TEXTS.en;
}

export function createFormErrorPage(options: FormErrorPageOptions) {
  return async function formErrorPage(refusal: FormRefusal): Promise<Response> {
    const [locale, stylesheets] = await Promise.all([options.locale(), options.stylesheets()]);
    const text = formErrorTexts(locale);
    const intro =
      refusal.status === 413 ? text.tooLarge : refusal.status === 429 ? text.tooMany : text.fields;
    const items =
      refusal.status === 400
        ? refusal.problems.map((problem) => {
            const label =
              problem.field === null ? text.form : (refusal.labels[problem.field] ?? problem.field);
            const message =
              (problem.code === undefined ? undefined : text.codes[problem.code]) ??
              problem.message;
            return h("li", null, h("strong", null, label), ": ", message);
          })
        : [];
    const html = renderDocument({
      lang: locale,
      title: text.title,
      stylesheets,
      noindex: true,
      body: h(
        "main",
        { class: "cms-form-refused" },
        h("h1", null, text.title),
        h("p", null, intro),
        items.length === 0 ? null : h("ul", null, items),
        h("p", null, h("a", { href: refusal.back, "data-cms-back": "" }, text.back)),
        h("script", { type: "module", src: options.script }),
      ),
    });
    return new Response(html, {
      status: refusal.status,
      headers: {
        ...PUBLIC_SECURITY_HEADERS,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": publicContentSecurityPolicy({ selfScripts: true }),
        "cache-control": "no-store",
      },
    });
  };
}

export type FormErrorPage = ReturnType<typeof createFormErrorPage>;
