import type { Metadata } from "next";

import { AgentEmbedChat } from "@/components/agents/agent-embed-chat";
import { EmbedChat } from "@/components/agents/embed-chat";
import { readEmbedLook } from "@/lib/agents/embed";
import { isAgentEmbedOn } from "@/server/agents/builder";
import { publicAgentView } from "@/server/agents/studio-api";
import { assistantStores, ensureLoaded, findAssistant } from "@/server/assistants";
import { getAppDatabase } from "@/server/db";
import { PUBLIC_QUESTION_MAX } from "@/server/chat";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Assistant", robots: { index: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadAssistant(id: string) {
  const stores = assistantStores();
  const cached = await stores.assistants.get(id);
  if (cached !== null) return cached;
  const guest = await currentGuest();
  if (guest === null) return null;
  const view = await findAssistant(guest.app, guest.session.userId, id);
  if (view === null) return null;
  await ensureLoaded(stores, view);
  return stores.assistants.get(id);
}

async function loadPublicAgent(id: string) {
  if (!isAgentEmbedOn()) return null;
  return publicAgentView(await getAppDatabase(), id);
}

export default async function EmbedPage({ params, searchParams }: PageProps<"/embed/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  const widget = query.widget === "1";
  const agent = UUID.test(id) ? await loadPublicAgent(id) : null;
  if (agent !== null)
    return (
      <AgentEmbedChat
        agentId={agent.id}
        name={agent.name}
        description={agent.description}
        widget={widget}
        look={readEmbedLook(query)}
      />
    );
  const record = UUID.test(id) ? await loadAssistant(id) : null;
  if (record === null) {
    return (
      <div className="flex h-full min-h-48 flex-col items-center justify-center gap-1 px-4 py-8 text-center">
        <p className="text-sm font-medium text-text">This assistant is offline</p>
        <p className="max-w-xs text-xs text-text-muted text-pretty">
          It may have been deleted, or the server restarted and its index is being rebuilt.
        </p>
      </div>
    );
  }
  const assistant = record.config;
  return (
    <EmbedChat
      assistantId={assistant.id}
      name={assistant.name}
      host={assistant.url}
      starterQuestions={assistant.starterQuestions.slice(0, 3)}
      maxQuestion={PUBLIC_QUESTION_MAX}
      widget={widget}
    />
  );
}
