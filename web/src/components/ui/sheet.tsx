// shadcn/ui Sheet (a Dialog that slides in from an edge), trimmed to the left side we use.
import * as SheetPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";
import { cn, useReturnFocus } from "../../lib/utils";

export const Sheet = SheetPrimitive.Root;
export const SheetTitle = SheetPrimitive.Title;

export function SheetContent({ className, onOpenAutoFocus, ...props }: ComponentProps<typeof SheetPrimitive.Content>) {
  const focus = useReturnFocus(onOpenAutoFocus);
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="fixed inset-0 z-40 bg-black/30" />
      <SheetPrimitive.Content
        aria-describedby={undefined}
        {...focus}
        className={cn("fixed inset-y-0 left-0 z-40 flex bg-shell shadow-xl outline-none", className)}
        {...props}
      />
    </SheetPrimitive.Portal>
  );
}
