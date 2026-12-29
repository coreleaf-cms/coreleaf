/** The block's words on the public site, in the site's language (English by default). */
export interface GuestbookStrings {
  readonly name: string;
  readonly message: string;
  readonly from: string;
  readonly sign: string;
  readonly signed: string;
  readonly empty: string;
  readonly left: string;
  readonly edition: string;
}

export const ALL_STRINGS: Readonly<Record<string, GuestbookStrings>> = {
  en: {
    name: "Your name",
    message: "Your message",
    from: "Where you write from",
    sign: "Sign",
    signed: "Thank you for signing.",
    empty: "No one has signed yet.",
    left: "{count} characters left",
    edition: "Guestbook {edition}",
  },
  es: {
    name: "Tu nombre",
    message: "Tu mensaje",
    from: "Desde dónde escribes",
    sign: "Firmar",
    signed: "Gracias por firmar.",
    empty: "Nadie ha firmado todavía.",
    left: "Quedan {count} caracteres",
    edition: "Libro de visitas {edition}",
  },
};

export function stringsFor(locale: string): GuestbookStrings {
  const language = locale.toLowerCase().split("-")[0] ?? "en";
  return ALL_STRINGS[language] ?? (ALL_STRINGS["en"] as GuestbookStrings);
}
