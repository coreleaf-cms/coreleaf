import { Badge, type BadgeTone, useTranslate } from "@coreleaf/admin-ui";
import type { EntryStatus } from "@coreleaf/schema";
import { Archive, CircleCheck, Clock, Eye, type LucideIcon, PencilLine } from "lucide-react";
import { coreMessages } from "./messages.ts";

const LOOK: Record<EntryStatus, { tone: BadgeTone; icon: LucideIcon }> = {
  draft: { tone: "neutral", icon: PencilLine },
  review: { tone: "warning", icon: Eye },
  scheduled: { tone: "info", icon: Clock },
  published: { tone: "success", icon: CircleCheck },
  archived: { tone: "neutral", icon: Archive },
};

/** An entry's status: its icon and its name, never a color alone (the redesign, R-4). */
export function StatusBadge({ status }: { status: EntryStatus }) {
  const t = useTranslate(coreMessages);
  const { tone, icon } = LOOK[status];
  return (
    <Badge tone={tone} icon={icon}>
      {t(`status.${status}`)}
    </Badge>
  );
}
