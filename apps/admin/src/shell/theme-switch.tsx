import { useTranslate } from "@coreleaf/admin-ui";
import { Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { coreMessages } from "../messages.ts";
import { setThemeChoice, THEME_CHOICES, type ThemeChoice, themeChoice } from "../theme.ts";

const ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

/**
 * The theme's three choices in the top bar (the redesign's R-2): system, light
 * and dark, as toggle buttons; the pressed one is the choice kept.
 */
export function ThemeSwitch() {
  const t = useTranslate(coreMessages);
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice);
  return (
    <fieldset className="flex items-center rounded-md border border-border p-0.5">
      <legend className="sr-only">{t("theme.label")}</legend>
      {THEME_CHOICES.map((option) => {
        const Icon = ICONS[option];
        return (
          <button
            key={option}
            type="button"
            aria-pressed={choice === option}
            aria-label={t(`theme.${option}`)}
            title={t(`theme.${option}`)}
            onClick={() => {
              setThemeChoice(option);
              setChoice(option);
            }}
            className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <Icon aria-hidden className="size-4" />
          </button>
        );
      })}
    </fieldset>
  );
}
