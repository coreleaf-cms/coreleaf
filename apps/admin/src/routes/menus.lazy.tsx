import { createLazyRoute } from "@tanstack/react-router";
import { MenusList } from "./appearance-menus.tsx";

/** Menus, a screen of the sidebar's Manage group (the redesign's R-2, R-5). */
export const MenusRoute = createLazyRoute("/session/menus")({ component: MenusList });
