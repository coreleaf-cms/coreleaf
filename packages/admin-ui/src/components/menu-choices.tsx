import CheckIcon from "lucide-react/icons/check";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../cn.ts";

// Menu items that are chosen: on and off, or one of a group. Apart from
// dropdown-menu.tsx, which the admin's initial chunk loads.

const itemClass =
  "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted";

function Indicator() {
  return (
    <span className="absolute left-2 flex size-4 items-center justify-center">
      <MenuPrimitive.ItemIndicator>
        <CheckIcon className="size-4" aria-hidden />
      </MenuPrimitive.ItemIndicator>
    </span>
  );
}

/** An item that is on or off (`menuitemcheckbox`). */
export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem className={cn(itemClass, className)} {...props}>
      <Indicator />
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

export function DropdownMenuRadioGroup(props: ComponentProps<typeof MenuPrimitive.RadioGroup>) {
  return <MenuPrimitive.RadioGroup {...props} />;
}

/** One of a group of choices (`menuitemradio`). */
export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.RadioItem>) {
  return (
    <MenuPrimitive.RadioItem className={cn(itemClass, className)} {...props}>
      <Indicator />
      {children}
    </MenuPrimitive.RadioItem>
  );
}
