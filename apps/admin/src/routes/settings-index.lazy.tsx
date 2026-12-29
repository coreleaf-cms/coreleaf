import { Card, themeLabel, useLocale, useTranslate } from "@coreleaf/admin-ui";
import type { PluginView } from "@coreleaf/sdk";
import { useQuery } from "@tanstack/react-query";
import { createLazyRoute, getRouteApi, Link, type LinkProps } from "@tanstack/react-router";
import {
  Activity,
  BookOpen,
  ChevronRight,
  DatabaseBackup,
  FileCode,
  Image,
  KeyRound,
  Languages,
  Link as LinkIcon,
  type LucideIcon,
  Mail,
  Search,
  Share2,
  SlidersHorizontal,
} from "lucide-react";
import { coreMessages } from "../messages.ts";
import { PageHeader } from "../page-header.tsx";
import { pluginsQuery } from "../plugin-queries.ts";
import { type SettingsSection, settingsSections } from "../queries.ts";

const session = getRouteApi("/session");

/** The seo plugin has a group of its own in the index (the redesign's spec, section 4). */
const SEO_PLUGIN = "@coreleaf/plugin-seo";

type Messages = (typeof coreMessages)["catalogs"]["en"];
type Key = keyof Messages & string;

interface Row {
  key: string;
  icon: LucideIcon;
  title: string;
  description: string;
  link: LinkProps;
}

const SECTION_ROWS = {
  general: {
    icon: SlidersHorizontal,
    title: "settings.sectionGeneral",
    description: "settings.aboutGeneral",
  },
  reading: {
    icon: BookOpen,
    title: "settings.sectionReading",
    description: "settings.aboutReading",
  },
  links: { icon: LinkIcon, title: "settings.sectionLinks", description: "settings.aboutLinks" },
  social: { icon: Share2, title: "settings.sectionSocial", description: "settings.aboutSocial" },
  language: {
    icon: Languages,
    title: "settings.sectionLanguage",
    description: "settings.aboutLanguage",
  },
  media: { icon: Image, title: "settings.sectionMedia", description: "settings.aboutMedia" },
  system: { icon: Activity, title: "settings.sectionSystem", description: "settings.aboutSystem" },
  email: { icon: Mail, title: "settings.sectionEmail", description: "settings.aboutEmail" },
  backups: {
    icon: DatabaseBackup,
    title: "settings.sectionBackups",
    description: "settings.aboutBackups",
  },
  secrets: {
    icon: KeyRound,
    title: "settings.sectionSecrets",
    description: "settings.aboutSecrets",
  },
  config: { icon: FileCode, title: "settings.sectionConfig", description: "settings.aboutConfig" },
} as const satisfies Record<SettingsSection, { icon: LucideIcon; title: Key; description: Key }>;

const SITE: readonly SettingsSection[] = [
  "general",
  "social",
  "reading",
  "links",
  "language",
  "media",
];
const SYSTEM: readonly SettingsSection[] = ["system", "email", "backups", "secrets", "config"];

/**
 * Settings' index (the redesign's R-6): groups of rows, each opening its page.
 * SEO's row leads to its plugin's settings. Appearance and Plugins are not
 * here: the sidebar already leads to them.
 */
function SettingsIndex() {
  const t = useTranslate(coreMessages);
  const locale = useLocale();
  const { me } = session.useRouteContext();
  const sections = settingsSections(me.capabilities);
  const managesPlugins = me.capabilities.includes("plugins:manage");
  const plugins = useQuery({ ...pluginsQuery, enabled: managesPlugins }).data?.plugins ?? [];

  const section = (name: SettingsSection): Row => ({
    key: name,
    icon: SECTION_ROWS[name].icon,
    title: t(SECTION_ROWS[name].title),
    description: t(SECTION_ROWS[name].description),
    link: { to: "/settings/$section", params: { section: name } },
  });
  const plugin = (view: PluginView, icon: LucideIcon): Row => ({
    key: view.name,
    icon,
    title: view.label === null ? view.name : themeLabel(view.label, locale),
    description: t("settings.aboutPlugin"),
    link: { to: "/plugins", search: { settings: view.name } },
  });
  // The seo plugin, installed and usable, with settings: the Plugins screen offers them.
  const withSettings = plugins.filter(
    (view) =>
      (view.status === "active" || view.status === "inactive") &&
      view.problem === null &&
      view.settings.length + view.secrets.length > 0,
  );
  const seo = withSettings.filter((view) => view.name === SEO_PLUGIN && view.status === "active");

  const groups: { title: string; rows: Row[] }[] = [
    { title: t("settings.groupSite"), rows: SITE.filter((s) => sections.includes(s)).map(section) },
    { title: t("settings.groupSeo"), rows: seo.map((view) => plugin(view, Search)) },
    {
      title: t("settings.sectionSystem"),
      rows: SYSTEM.filter((s) => sections.includes(s)).map(section),
    },
  ];

  return (
    <section className="flex max-w-3xl flex-col gap-8">
      <PageHeader title={t("nav.settings")} description={t("settings.intro")} />
      {groups
        .filter((group) => group.rows.length > 0)
        .map((group) => (
          <section key={group.title} className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">{group.title}</h2>
            <Card className="gap-0 overflow-hidden py-0">
              <ul className="divide-y divide-border">
                {group.rows.map((row) => (
                  <li key={row.key}>
                    <Link
                      {...row.link}
                      className="flex items-center gap-4 px-4 py-3 outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <row.icon
                        aria-hidden="true"
                        className="size-5 shrink-0 text-muted-foreground"
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm font-medium">{row.title}</span>
                        <span className="text-sm text-muted-foreground">{row.description}</span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))}
    </section>
  );
}

export const SettingsIndexRoute = createLazyRoute("/session/settings")({
  component: SettingsIndex,
});
