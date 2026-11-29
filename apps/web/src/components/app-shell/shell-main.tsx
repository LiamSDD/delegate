"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { isEditorPage } from "./nav-model";

export function ShellMain({ children }: { children: ReactNode }) {
  const editor = isEditorPage(usePathname());
  return (
    <main
      id="main"
      tabIndex={-1}
      data-editor={editor ? "true" : undefined}
      className={cn(
        "flex min-w-0 flex-1 flex-col bg-bg outline-none",
        editor
          ? "h-dvh overflow-hidden"
          : "lg:my-(--shell-gap) lg:mr-(--shell-gap) lg:min-h-[calc(100dvh-2*var(--shell-gap))] lg:rounded-xl lg:border lg:border-border lg:shadow-sm",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </main>
  );
}
