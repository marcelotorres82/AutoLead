import * as React from "react";
import { cn } from "@/lib/utils";

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-11 w-full rounded-lg border border-[#d5dfec] bg-white px-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:ring-2 focus:ring-[#38bdf8] dark:border-[#26364a] dark:bg-[#090e19] dark:text-[#e6edf7] dark:placeholder:text-slate-500",
        className,
      )}
      {...props}
    />
  );
}
