/** How much of a hook's error the admin shows (D8 of phase 2 task 10). */
export const HOOK_ERROR_LENGTH = 300;

/**
 * A hook's error as the admin shows it: its first 300 characters, as plain
 * text. It may hold sensitive data or HTML, so it is never rendered as
 * markup; the full error and its stack are only in the server's log.
 */
export function hookErrorText(message: string): string {
  const characters = Array.from(message);
  return characters.length > HOOK_ERROR_LENGTH
    ? `${characters.slice(0, HOOK_ERROR_LENGTH - 1).join("")}…`
    : message;
}
