// Memberships, a test plugin (ADR 0042): not bundled, not built, plain JavaScript.
// The restricted text lives in its own table, never in the block's attrs: the
// attrs reach the public API, the feed and search.
import { h } from "preact";
import { z } from "zod";

const LEVELS = ["free", "pro"];
const rank = (level) => Math.max(0, LEVELS.indexOf(level));

async function upsert(tables, table, where, values) {
  const changed = await tables.update(table, where, values);
  if (changed === 0) await tables.insert(table, { ...where, ...values });
}

export default {
  visitor: {
    // Once a minute per user at most: the core keeps the value.
    async level(user, context) {
      const [row] = await context.tables.select("levels", { user_id: user.id }, { limit: 1 });
      return typeof row?.level === "string" ? row.level : "free";
    },
  },
  blocks: {
    restricted: {
      async load(attrs, ctx) {
        const slug = String(attrs.content);
        const needed = String(attrs.level);
        ctx.tag(`restricted:${slug}`);
        const level = ctx.visitor("memberships:level") ?? "free";
        if (rank(level) < rank(needed)) return { allowed: false, needed };
        const [row] = await ctx.context.tables.select("restricted", { slug }, { limit: 1 });
        return { allowed: true, body: typeof row?.body === "string" ? row.body : "" };
      },
      render: ({ data }) =>
        data.allowed
          ? h("div", { class: "members-only" }, data.body)
          : h("p", { class: "members-locked" }, `For ${data.needed} members`),
      fallback: () => h("p", { class: "members-locked" }, "Members only"),
    },
  },
  routes: [
    {
      method: "PUT",
      path: "/levels/:user",
      summary: "Sets a user's level",
      access: { capability: "users:manage" },
      params: z.object({ user: z.string().min(1).max(200) }),
      body: z.object({ level: z.enum(LEVELS) }),
      response: { kind: "empty" },
      async handler({ params, body }, context) {
        await upsert(context.tables, "levels", { user_id: params.user }, { level: body.level });
      },
    },
    {
      method: "PUT",
      path: "/restricted/:slug",
      summary: "Sets a restricted text",
      access: { capability: "users:manage" },
      params: z.object({ slug: z.string().min(1).max(200) }),
      body: z.object({ body: z.string().max(10_000) }),
      response: { kind: "empty" },
      async handler({ params, body }, context) {
        await upsert(context.tables, "restricted", { slug: params.slug }, { body: body.body });
        context.pages.invalidate(`restricted:${params.slug}`);
      },
    },
  ],
};
