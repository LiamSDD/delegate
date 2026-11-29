import { redirect } from "next/navigation";

export default async function AgentWorkflowsPage({ params }: PageProps<"/agents/[id]/workflows">) {
  const { id } = await params;
  redirect(`/studio/agents/${encodeURIComponent(id)}?tab=workflows`);
}
