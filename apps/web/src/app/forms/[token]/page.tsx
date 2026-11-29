import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PublicForm } from "@/components/flows/public-form";
import { getAppDatabase } from "@/server/db";
import { publicForm } from "@/server/flows/pages";

export const metadata: Metadata = { title: "Form", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function FormPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await publicForm(await getAppDatabase(), token);
  if (form === null) notFound();
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-8 px-4 py-12 sm:px-6 sm:py-16">
      <PublicForm token={token} title={form.title} intro={form.intro} fields={form.fields} />
    </div>
  );
}
