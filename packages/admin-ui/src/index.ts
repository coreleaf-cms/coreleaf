// Public API of @coreleaf/admin-ui: components, translations and their React bindings.
// Styles and tokens: import "@coreleaf/admin-ui/styles.css".

export { Badge, type BadgeProps, type BadgeTone } from "./components/badge.tsx";
export { Button, type ButtonProps } from "./components/button.tsx";
export {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./components/card.tsx";
export {
  Combobox,
  type ComboboxOption,
  type ComboboxProps,
  filterOptions,
} from "./components/combobox.tsx";
export { ConfirmDialog, type ConfirmDialogProps } from "./components/confirm-dialog.tsx";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "./components/dialog.tsx";
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./components/dropdown-menu.tsx";
export { EmptyState, type EmptyStateProps } from "./components/empty-state.tsx";
export { Input } from "./components/input.tsx";
export { Label } from "./components/label.tsx";
export {
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "./components/menu-choices.tsx";
export { MoveButtons, type MoveButtonsProps } from "./components/move-buttons.tsx";
export { type RowAction, RowActions, type RowActionsProps } from "./components/row-actions.tsx";
export { Sheet, type SheetProps } from "./components/sheet.tsx";
export {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/table.tsx";
export { Toolbar, ToolbarButton, ToolbarSeparator } from "./components/toolbar.tsx";
export {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/tooltip.tsx";
export {
  ADMIN_LOCALES,
  type AdminLocale,
  type Catalog,
  type Catalogs,
  catalogProblems,
  formatDate,
  formatNumber,
  type Message,
  type MessageArgs,
  type Messages,
  matchLocale,
  type PluralMessage,
  registeredNamespaces,
  registerMessages,
  resolveAdminLocale,
  type Translate,
  type Translation,
  type TranslatorOptions,
  themeLabel,
  translator,
} from "./i18n.ts";
export {
  LocaleProvider,
  type LocaleProviderProps,
  useFormat,
  useLocale,
  useTranslate,
} from "./locale.tsx";
export { uiMessages } from "./messages.ts";
export type {
  PluginApiClient,
  PluginApiError,
  PluginBlockEditorProps,
  PluginEntrySidebarProps,
  PluginPage,
  PluginPageProps,
  PluginPanelProps,
  PluginUiProps,
} from "./plugin-ui.ts";
