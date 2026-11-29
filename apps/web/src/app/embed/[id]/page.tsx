import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentEmbedChat } from "@/components/agents/agent-embed-chat";
import { EmbedChat } from "@/components/agents/embed-chat";
import { EmptyState } from "@/components/ui/page";
import { readEmbedLook } from "@/lib/agents/embed";
import { isAgentEmbedOn } from "@/server/agents/builder";
import { type EmbedAvailability, embedAvailability } from "@/server/agents/studio-api";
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

async function loadPublicAgent(id: string): Promise<EmbedAvailability> {
  if (!isAgentEmbedOn()) return { kind: "unavailable" };
  const guest = await currentGuest();
  return embedAvailability(await getAppDatabase(), id, guest?.session ?? null);
}

function Unavailable({ title, description }: { title: string; description: ReactNode }) {
  return (
    <div className="flex h-full min-h-48 flex-col items-center justify-center p-4">
      <EmptyState className="w-full max-w-sm" title={title} description={description} />
    </div>
  );
}

export default async function EmbedPage({ params, searchParams }: PageProps<"/embed/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  const widget = query.widget === "1";
  const found: EmbedAvailability = UUID.test(id)
    ? await loadPublicAgent(id)
    : { kind: "unavailable" };
  if (found.kind === "public")
    return (
      <AgentEmbedChat
        agentId={found.view.id}
        name={found.view.name}
        description={found.view.description}
        widget={widget}
        look={readEmbedLook(query)}
      />
    );
  if (found.kind === "private")
    return (
      <Unavailable
        title="This agent is private"
        description={
          <>
            Only you can talk to it. Turn on public access in its{" "}
            <Link href={`/studio/agents/${found.agentId}?tab=share`} target="_top" className="link">
              Share and embed
            </Link>{" "}
            tab to use the link and the embed.
          </>
        }
      />
    );
  const record = UUID.test(id) ? await loadAssistant(id) : null;
  if (record === null)
    return (
      <Unavailable
        title="This assistant is not available"
        description="It may be private, or it no longer exists."
      />
    );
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
