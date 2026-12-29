import { useTranslate } from "@coreleaf/admin-ui";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import { menuQuery } from "../queries.ts";
import { MenuEditor } from "./appearance-menus.tsx";

const route = getRouteApi("/session/menus/$id");

/** One menu, on a page of its own: Menus › its name (the redesign's R-5). */
function MenuScreen() {
  const t = useTranslate(coreMessages);
  const { id } = route.useParams();
  const navigate = useNavigate();
  const { data: menu } = useSuspenseQuery(menuQuery(id));
  return (
    <section className="flex flex-col gap-6">
      <PageHeader title={menu.name} parents={[{ label: t("nav.menus"), to: "/menus" }]} />
      <div className="flex max-w-2xl flex-col gap-6">
        <MenuEditor
          id={id}
          // Deleted: nothing is left to lose, so the leave guard does not ask.
          onDeleted={() => void navigate({ to: "/menus", ignoreBlocker: true })}
        />
      </div>
    </section>
  );
}

export const MenuRoute = createLazyRoute("/session/menus/$id")({ component: MenuScreen });
