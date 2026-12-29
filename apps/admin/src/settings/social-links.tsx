import { Button, Input, Label, type Translate } from "@coreleaf/admin-ui";
import { MAX_SOCIAL_LINKS, SOCIAL_NETWORKS, type SocialNetwork } from "@coreleaf/schema";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useId } from "react";
import type { coreMessages } from "../messages.ts";

type T = Translate<(typeof coreMessages)["catalogs"]["en"]>;

/** A link as the form holds it: `label` only for `other`. */
export interface SocialLinkDraft {
  network: SocialNetwork;
  url: string;
  label?: string;
}

const NETWORK_LABELS = {
  instagram: "social.instagram",
  facebook: "social.facebook",
  linkedin: "social.linkedin",
  x: "social.x",
  youtube: "social.youtube",
  tiktok: "social.tiktok",
  whatsapp: "social.whatsapp",
  other: "social.other",
} as const satisfies Record<SocialNetwork, string>;

/** A stored list, read for the form: what is not a link is left out. */
export function socialDrafts(value: unknown): SocialLinkDraft[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): SocialLinkDraft[] => {
    if (typeof item !== "object" || item === null) return [];
    const { network, url, label } = item as Record<string, unknown>;
    if (!(SOCIAL_NETWORKS as readonly unknown[]).includes(network) || typeof url !== "string") {
      return [];
    }
    return [
      {
        network: network as SocialNetwork,
        url,
        ...(typeof label === "string" && { label }),
      },
    ];
  });
}

/**
 * Settings › Social links (ADR 0058, amended): the site's links, in the order a
 * theme shows them. Each one's errors come at `site.social.<index>.<field>`.
 */
export function SocialLinks({
  value,
  onChange,
  locked,
  errorsAt,
  t,
}: {
  value: readonly SocialLinkDraft[];
  onChange(next: SocialLinkDraft[]): void;
  locked: boolean;
  errorsAt(path: string): readonly string[];
  t: T;
}) {
  const id = useId();
  const change = (index: number, patch: Partial<SocialLinkDraft>) =>
    onChange(
      value.map((link, at) => {
        if (at !== index) return link;
        const next = { ...link, ...patch };
        if (next.network !== "other") delete next.label;
        return next;
      }),
    );
  const move = (index: number, by: -1 | 1) => {
    const next = [...value];
    const [link] = next.splice(index, 1);
    if (link !== undefined) next.splice(index + by, 0, link);
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-4">
      {locked && <p className="text-sm text-muted-foreground">{t("settings.locked")}</p>}
      {value.length === 0 && <p className="text-sm text-muted-foreground">{t("social.empty")}</p>}
      <ol className="flex flex-col gap-4">
        {value.map((link, index) => {
          const row = `${id}-${index}`;
          const position = { position: index + 1 };
          const urlErrors = errorsAt(`${index}.url`);
          const labelErrors = errorsAt(`${index}.label`);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a link has no id; its place is its identity.
            <li key={index} className="flex flex-col gap-3 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`${row}-network`}>{t("social.network")}</Label>
                  <select
                    id={`${row}-network`}
                    disabled={locked}
                    className="h-9 rounded-md border border-border bg-surface px-3 text-sm"
                    value={link.network}
                    onChange={(event) =>
                      change(index, { network: event.target.value as SocialNetwork })
                    }
                  >
                    {SOCIAL_NETWORKS.map((network) => (
                      <option key={network} value={network}>
                        {t(NETWORK_LABELS[network])}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                  <Label htmlFor={`${row}-url`}>{t("social.url")}</Label>
                  <Input
                    id={`${row}-url`}
                    type="url"
                    spellCheck={false}
                    disabled={locked}
                    placeholder={link.network === "whatsapp" ? "https://wa.me/…" : "https://"}
                    value={link.url}
                    onChange={(event) => change(index, { url: event.target.value })}
                    {...(urlErrors.length > 0 && {
                      "aria-invalid": true,
                      "aria-describedby": `${row}-url-errors`,
                    })}
                  />
                </div>
                {link.network === "other" && (
                  <div className="flex min-w-40 flex-col gap-1.5">
                    <Label htmlFor={`${row}-label`}>{t("social.label")}</Label>
                    <Input
                      id={`${row}-label`}
                      disabled={locked}
                      value={link.label ?? ""}
                      onChange={(event) => change(index, { label: event.target.value })}
                      {...(labelErrors.length > 0 && {
                        "aria-invalid": true,
                        "aria-describedby": `${row}-label-errors`,
                      })}
                    />
                  </div>
                )}
                {!locked && (
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={index === 0}
                      aria-label={t("social.moveUp", position)}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp aria-hidden="true" className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={index === value.length - 1}
                      aria-label={t("social.moveDown", position)}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown aria-hidden="true" className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("social.remove", position)}
                      onClick={() => onChange(value.filter((_, at) => at !== index))}
                    >
                      <Trash2 aria-hidden="true" className="size-4 text-danger" />
                    </Button>
                  </div>
                )}
              </div>
              {urlErrors.length > 0 && (
                <p id={`${row}-url-errors`} className="text-sm text-danger">
                  {urlErrors.join(" ")}
                </p>
              )}
              {labelErrors.length > 0 && (
                <p id={`${row}-label-errors`} className="text-sm text-danger">
                  {labelErrors.join(" ")}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {!locked && value.length < MAX_SOCIAL_LINKS && (
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onChange([...value, { network: "instagram", url: "" }])}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("social.add")}
          </Button>
        </div>
      )}
    </div>
  );
}
