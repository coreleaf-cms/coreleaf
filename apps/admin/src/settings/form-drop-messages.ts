import { registerMessages } from "@coreleaf/admin-ui";

/**
 * Texts of the form submissions dropped by the honeypot or the antispam, on the System page
 * (ADR 0040). A namespace of their own, loaded with that screen, so the initial chunk keeps its
 * budget.
 */
export const formDropMessages = registerMessages("form-drops", {
  en: {
    "system.formDrops": "Dropped form submissions",
    "system.formDropsHelp":
      "Submissions caught by the hidden field or the antispam since the server started: answered as sent, and not stored.",
    "system.noFormDrops": "None.",
    "system.formDrop":
      "{plugin}, form {form}: {honeypot} by the hidden field, {antispam} by the antispam; the last on {date}",
  },
  es: {
    "system.formDrops": "Envíos de formularios descartados",
    "system.formDropsHelp":
      "Envíos que detuvo el campo oculto o el antispam desde que arrancó el servidor: se respondieron como enviados y no se guardaron.",
    "system.noFormDrops": "Ninguno.",
    "system.formDrop":
      "{plugin}, formulario {form}: {honeypot} por el campo oculto, {antispam} por el antispam; el último el {date}",
  },
});
