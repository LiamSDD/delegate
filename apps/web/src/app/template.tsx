import { headers } from "next/headers";
import type { ReactNode } from "react";

import { EMBED_REQUEST_HEADER } from "@/lib/security-headers";

export default async function Template({ children }: { children: ReactNode }) {
  if ((await headers()).get(EMBED_REQUEST_HEADER) === "1") return children;
  return <div className="flex min-w-0 flex-1 flex-col motion-safe:animate-page-in">{children}</div>;
}
