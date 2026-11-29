import { recordLinkAccess } from "@delegate/db/studio-settings";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SharedShell } from "@/components/studio-ship/shared-shell";
import { isStudioEnabled } from "@/flags";
import { sharedPageParts } from "@/lib/studio-ship/shared-page";
import { resolveSharedPage } from "@/lib/studio-ship/hosted";
import { getAppDatabase } from "@/server/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared page",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nocache: true,
    googleBot: { index: false, follow: false, noarchive: true },
  },
  referrer: "no-referrer",
};

export default async function SharedPage({ params }: PageProps<"/s/[slug]">) {
  const { slug } = await params;
  if (!isStudioEnabled(process.env, "sharing")) notFound();
  const page = await resolveSharedPage(slug, sharedPageParts());
  if (page.kind !== "live") notFound();
  const access = await recordLinkAccess((await getAppDatabase()).db, slug, true);
  if (!access.visible) notFound();
  return <SharedShell bundle={page.bundle} author={page.author} expiresAt={page.expiresAt} />;
}
