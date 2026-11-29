import { redirect } from "next/navigation";

export default async function EditAgentPage({ params }: PageProps<"/agents/[id]/edit">) {
  const { id } = await params;
  redirect(`/studio/agents/${encodeURIComponent(id)}`);
}
