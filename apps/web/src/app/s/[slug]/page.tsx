import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PUBLICATION_SLUG_PATTERN } from "@delegate/studio";

import { StudioUnavailable } from "@/components/studio/studio-unavailable";

export const metadata: Metadata = {
  title: "Shared page",
  robots: { index: false, follow: false, nocache: true },
};

export default async function SharedPage({ params }: PageProps<"/s/[slug]">) {
  const { slug } = await params;
  if (!PUBLICATION_SLUG_PATTERN.test(slug)) notFound();
  return <StudioUnavailable reason="share-off" />;
}
