import { registerMessages } from "./i18n.ts";

/** Text of the components themselves. */
export const uiMessages = registerMessages("ui", {
  en: {
    close: "Close",
    cancel: "Cancel",
    moveUp: "Move up",
    moveDown: "Move down",
  },
  es: {
    close: "Cerrar",
    cancel: "Cancelar",
    moveUp: "Subir",
    moveDown: "Bajar",
  },
});
