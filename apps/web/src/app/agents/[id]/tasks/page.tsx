import { redirect } from "next/navigation";

export default async function AgentTasksPage({ params }: PageProps<"/agents/[id]/tasks">) {
  const { id } = await params;
  redirect(`/studio/agents/${encodeURIComponent(id)}?tab=tasks`);
}
