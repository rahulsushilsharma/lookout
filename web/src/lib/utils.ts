import { useRef } from "react";
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

// Radix returns focus only to a DialogTrigger. Ours open from shortcuts and unrelated buttons, so remember what had focus.
export function useReturnFocus(onOpen?: (e: Event) => void) {
  const prev = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (e: Event) => { prev.current = document.activeElement as HTMLElement | null; onOpen?.(e); },
    onCloseAutoFocus: (e: Event) => { e.preventDefault(); prev.current?.focus(); },
  };
}
