import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { HONEYPOT_FIELD, HoneypotField, pluginForm } from "./form.ts";
import { definePlugin } from "./plugin.ts";

describe("public forms in definePlugin (ADR 0040)", () => {
  const contact = pluginForm({
    name: "contact",
    summary: "Contact",
    fields: z.object({ email: z.email(), message: z.string().max(500) }),
    handler: ({ fields }) => {
      expectTypeOf(fields.email).toEqualTypeOf<string>();
      return { redirect: "/thanks" };
    },
  });

  it("takes forms with kebab-case names, once each", () => {
    expect(() => definePlugin({ forms: [contact], antispam: () => false })).not.toThrow();
    expect(() => definePlugin({ forms: [contact, contact] })).toThrow(/declared twice/);
    expect(() => definePlugin({ forms: [{ ...contact, name: "Contact" }] })).toThrow(/kebab-case/);
    expect(() => definePlugin({ forms: [{ ...contact, maxBytes: 1024 * 1024 }] })).toThrow();
  });

  it("gives a honeypot people neither see nor reach", () => {
    type Node = { type?: unknown; props?: Record<string, unknown> };
    const all = (node: unknown): Node[] => {
      if (Array.isArray(node)) return node.flatMap(all);
      if (typeof node !== "object" || node === null) return [];
      const vnode = node as Node;
      return [vnode, ...all(vnode.props?.["children"])];
    };
    const nodes = all(HoneypotField());
    expect(nodes[0]?.props?.["aria-hidden"]).toBe("true");
    // A class the site's stylesheet puts off screen: the public CSP refuses inline styles.
    expect(nodes[0]?.props?.["class"]).toBe("cms-honeypot");
    expect(nodes[0]?.props?.["style"]).toBeUndefined();
    expect(nodes.find((node) => node.type === "input")?.props).toMatchObject({
      name: HONEYPOT_FIELD,
      tabIndex: -1,
      autocomplete: "off",
      value: "",
    });
  });
});
