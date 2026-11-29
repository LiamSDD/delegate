import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PublicForm } from "@/components/flows/public-form";
import { PageShell } from "@/components/ui/page";
import { getAppDatabase } from "@/server/db";
import { publicForm } from "@/server/flows/pages";

export const metadata: Metadata = { title: "Form", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function FormPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await publicForm(await getAppDatabase(), token);
  if (form === null) notFound();
  return (
    <PageShell width="narrow">
      <div className="panel mx-auto w-full max-w-2xl min-w-0 p-[clamp(1.25rem,0.75rem+2.5vw,2.5rem)]">
        <PublicForm token={token} title={form.title} intro={form.intro} fields={form.fields} />
      </div>
    </PageShell>
  );
}
