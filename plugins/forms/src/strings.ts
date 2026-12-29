/** The form's own words on the public site, in the site's language (English by default). */
export interface FormStrings {
  readonly send: string;
  readonly sending: string;
  readonly choose: string;
  readonly required: string;
  /** What is wrong with a value the server refused, by the field's kind. */
  readonly missing: string;
  readonly tooLong: string;
  readonly email: string;
  readonly option: string;
  readonly check: string;
  readonly consent: string;
  readonly invalid: string;
  /** What is wrong with the whole submission. */
  readonly fix: string;
  readonly failed: string;
  readonly tooMany: string;
  readonly tooLarge: string;
  readonly gone: string;
}

const STRINGS: Readonly<Record<string, FormStrings>> = {
  en: {
    send: "Send",
    sending: "Sending…",
    choose: "Choose…",
    required: "required",
    missing: "Fill this in.",
    tooLong: "At most {max} characters.",
    email: "Enter an email address, such as name@example.com.",
    option: "Choose one of the options.",
    check: "Check this box to send the form.",
    consent: "Check this box to send the form.",
    invalid: "Check this value.",
    fix: "The form was not sent: check the marked fields.",
    failed: "The form could not be sent. Try again in a moment.",
    tooMany: "Too many submissions from here. Try again in a few minutes.",
    tooLarge: "The submission is too long.",
    gone: "This form no longer takes submissions.",
  },
  es: {
    send: "Enviar",
    sending: "Enviando…",
    choose: "Elige…",
    required: "obligatorio",
    missing: "Rellena este campo.",
    tooLong: "Como mucho {max} caracteres.",
    email: "Escribe una dirección de correo, como nombre@ejemplo.com.",
    option: "Elige una de las opciones.",
    check: "Marca esta casilla para enviar el formulario.",
    consent: "Marca esta casilla para enviar el formulario.",
    invalid: "Revisa este valor.",
    fix: "El formulario no se envió: revisa los campos marcados.",
    failed: "No se pudo enviar el formulario. Inténtalo de nuevo en un momento.",
    tooMany: "Demasiados envíos desde aquí. Inténtalo de nuevo en unos minutos.",
    tooLarge: "El envío es demasiado largo.",
    gone: "Este formulario ya no recibe envíos.",
  },
};

export function stringsFor(locale: string): FormStrings {
  const language = locale.toLowerCase().split("-")[0] ?? "en";
  return STRINGS[language] ?? (STRINGS["en"] as FormStrings);
}

/** Every language's words, for a test that they have the same keys. */
export const ALL_STRINGS = STRINGS;
