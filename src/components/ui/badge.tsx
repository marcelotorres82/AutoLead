import * as React from "react";
import { cn } from "@/lib/utils";

export function Badge({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#d5dfec] bg-[#eef3fa] px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-[#26364a] dark:bg-[#16243a] dark:text-slate-200",
        className,
      )}
      {...props}
    />
  );
}
