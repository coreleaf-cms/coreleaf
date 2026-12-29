import type { MailMessageInput } from "@coreleaf/plugin-kit";
import { z } from "zod";
import type { FormDefinition } from "./definition.ts";

/** The core's limits on a subject (ADR 0059). */
const SUBJECT_MAX = 200;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to replace them.
const CONTROL = /[\u0000-\u001f\u007f]+/g;
const Address = z.email().max(254);

/**
 * The email a submission sends to the form's `notify` addresses (ADR 0059),
 * or `null` when it has none. The recipients and the subject are what the
 * form's manager wrote; nothing the visitor sent goes in a header but a
 * valid address in the form's `replyTo` field, as Reply-To. The body is
 * plain text: each field's label and value, in the form's order.
 */
export function notificationOf(
  definition: FormDefinition,
  values: Readonly<Record<string, unknown>>,
  consented: boolean,
): MailMessageInput | null {
  if (definition.notify.length === 0) return null;
  const title = definition.title.replace(CONTROL, " ").trim();
  const subject = `New submission: ${title}`.slice(0, SUBJECT_MAX).trim();
  const blocks = definition.fields.map((field) => {
    const value = values[field.id];
    let text: string;
    if (field.type === "checkbox") text = value === true ? "Yes" : "No";
    else if (typeof value !== "string" || value === "") text = "—";
    else if (field.type === "select") {
      text = field.options.find((option) => option.value === value)?.label ?? value;
    } else text = value;
    return `${field.label}:\n${text}`;
  });
  if (definition.consent !== null) {
    blocks.push(`${definition.consent.text}\n${consented ? "Accepted" : "Not accepted"}`);
  }
  const reply = definition.replyTo === null ? undefined : values[definition.replyTo];
  const replyTo =
    typeof reply === "string" && Address.safeParse(reply).success && !/[\r\n]/.test(reply)
      ? reply
      : undefined;
  return {
    to: [...definition.notify],
    subject,
    text: `${blocks.join("\n\n")}\n`,
    ...(replyTo !== undefined && { replyTo }),
  };
}
