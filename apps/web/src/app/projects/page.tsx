import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { ProjectsBrowser } from "@/components/studio/studio-home";
import { StudioUnavailable } from "@/components/studio/studio-unavailable";
import { PageHeader, PageShell } from "@/components/ui/page";
import { studioPageMode } from "@/lib/studio/page-mode";
import { isStudioReady } from "@/server/studio/deps";

export const metadata: Metadata = {
  title: "Projects",
  robots: { index: false, follow: false },
};

export default function ProjectsPage() {
  const mode = studioPageMode(process.env, isStudioReady());
  if (mode !== "live") return <StudioUnavailable reason={mode} />;
  return (
    <PageShell>
      <PageHeader
        title="Projects"
        description="Everything built in this workspace. Open one to change it, check it or host it."
        actions={
          <Link href="/" className="btn btn-primary">
            <Plus aria-hidden="true" strokeWidth={2} />
            New project
          </Link>
        }
      />
      <ProjectsBrowser />
    </PageShell>
  );
}
