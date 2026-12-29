import { createContext, type ReactNode, useContext, useMemo } from "react";
import {
  type Catalog,
  formatDate,
  formatNumber,
  type Messages,
  type Translate,
  type TranslatorOptions,
  translator,
} from "./i18n.ts";

interface LocaleContextValue extends TranslatorOptions {
  readonly locale: string;
}

const LocaleContext = createContext<LocaleContextValue>({ locale: "en" });

export interface LocaleProviderProps extends TranslatorOptions {
  /** The admin language, from `resolveAdminLocale`. */
  readonly locale: string;
  readonly children?: ReactNode;
}

/** Sets the admin language for the components below it. */
export function LocaleProvider({ locale, onMissing, children }: LocaleProviderProps) {
  const value = useMemo<LocaleContextValue>(
    () => (onMissing === undefined ? { locale } : { locale, onMissing }),
    [locale, onMissing],
  );
  return <LocaleContext value={value}>{children}</LocaleContext>;
}

/** The admin language. */
export function useLocale(): string {
  return useContext(LocaleContext).locale;
}

/** A translator for the namespace of `messages`, in the admin language. */
export function useTranslate<C extends Catalog>(messages: Messages<C>): Translate<C> {
  const context = useContext(LocaleContext);
  return useMemo(() => translator(messages, context.locale, context), [messages, context]);
}

/** Date and number formatting in the admin language. */
export function useFormat() {
  const locale = useLocale();
  return useMemo(
    () => ({
      date: (date: Date | number, options?: Intl.DateTimeFormatOptions) =>
        formatDate(locale, date, options),
      number: (value: number, options?: Intl.NumberFormatOptions) =>
        formatNumber(locale, value, options),
    }),
    [locale],
  );
}
