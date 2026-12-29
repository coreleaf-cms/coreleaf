import { useTranslate } from "@coreleaf/admin-ui";
import { ApiError } from "@coreleaf/sdk";
import { coreMessages } from "../messages.ts";

/** What depends on an entry that a permanent delete would break (ADR 0031). */
export interface DeleteDependents {
  /** Reading settings the delete clears. */
  reading: string[];
  /** Menus whose items the delete removes (ADR 0031). */
  menus: { menuId: string; name: string; items: number }[];
}

/** What a `migration_needs_confirmation` of a permanent delete names; `null` for other errors. */
export function deleteDependents(error: unknown): DeleteDependents | null {
  if (!(error instanceof ApiError) || error.code !== "migration_needs_confirmation") return null;
  const details = (error.details ?? {}) as { reading?: unknown; menus?: unknown };
  const reading = Array.isArray(details.reading)
    ? details.reading.filter((key): key is string => typeof key === "string")
    : [];
  const menus = Array.isArray(details.menus)
    ? details.menus.flatMap((menu: unknown) => {
        if (typeof menu !== "object" || menu === null) return [];
        const { menuId, name, items } = menu as Record<string, unknown>;
        return typeof menuId === "string" && typeof name === "string" && typeof items === "number"
          ? [{ menuId, name, items }]
          : [];
      })
    : [];
  return { reading, menus };
}

/** The dependents, as the delete's confirmation says them: the editor's and the list's. */
export function DeleteDependentsNotes({ dependents }: { dependents: DeleteDependents }) {
  const t = useTranslate(coreMessages);
  return (
    <>
      {dependents.reading.map((key) => (
        <p key={key} className="text-sm font-medium">
          {t(key === "reading.frontPage" ? "entry.deleteFrontPage" : "entry.deletePostsPage")}
        </p>
      ))}
      {dependents.menus.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">{t("entry.deleteMenus")}</p>
          <ul className="list-disc pl-5">
            {dependents.menus.map((menu) => (
              <li key={menu.menuId}>
                {t("entry.deleteMenu", { name: menu.name, count: menu.items })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
