import { A2A_PROTOCOL_VERSION, type AgentCard } from "./schemas";

export interface CardMission {
  id: string;
  title: string;
  description: string;
}

export interface CardAgent {
  id: string;
  slug: string;
  description: string;
  spec: { name: string; description?: string; version?: number };
}

export interface CardOptions {
  pushNotifications: boolean;
}

export const PLATFORM_ENTRY_MISSION = "autopilot";

export function a2aAgentUrl(origin: string, agentId: string): string {
  return `${origin}/a2a/${encodeURIComponent(agentId)}`;
}

export function a2aMissionUrl(origin: string, missionId: string): string {
  return `${origin}/a2a/missions/${encodeURIComponent(missionId)}`;
}

function security(origin: string): Pick<AgentCard, "securitySchemes" | "securityRequirements"> {
  return {
    securitySchemes: {
      bearer: {
        httpAuthSecurityScheme: {
          scheme: "Bearer",
          description: `A Delegate workspace API token (dlg_…), or an OAuth access token issued by ${origin} for the resource ${origin}/a2a.`,
        },
      },
    },
    securityRequirements: [{ schemes: { bearer: { list: [] } } }],
  };
}

const MODES = {
  defaultInputModes: ["text/plain", "application/json"],
  defaultOutputModes: ["text/plain", "application/json"],
};

export function platformCard(
  missions: readonly CardMission[],
  origin: string,
  options: CardOptions,
): AgentCard {
  return {
    name: "Delegate",
    description:
      "Delegate turns a goal into finished, verified work: research, audits, assistants built from a site, and repository reviews. Each skill is a mission with its own endpoint; a message to the main endpoint starts Autopilot, which picks the missions itself. Plans and side effects keep their human approvals.",
    supportedInterfaces: [
      {
        url: a2aMissionUrl(origin, PLATFORM_ENTRY_MISSION),
        protocolBinding: "JSONRPC",
        protocolVersion: A2A_PROTOCOL_VERSION,
      },
    ],
    provider: { organization: "Delegate", url: origin },
    version: "1.0.0",
    capabilities: {
      streaming: true,
      pushNotifications: options.pushNotifications,
      extendedAgentCard: false,
    },
    ...security(origin),
    ...MODES,
    skills: missions.map((mission) => ({
      id: mission.id,
      name: mission.title,
      description: `${mission.description} Endpoint: ${a2aMissionUrl(origin, mission.id)}.`,
      tags: ["delegate", "mission"],
    })),
  };
}

export function agentCardFor(agent: CardAgent, origin: string, options: CardOptions): AgentCard {
  const description =
    [agent.description, agent.spec.description ?? ""]
      .map((text) => text.trim())
      .find((text) => text !== "") ?? agent.spec.name;
  return {
    name: agent.spec.name,
    description,
    supportedInterfaces: [
      {
        url: a2aAgentUrl(origin, agent.id),
        protocolBinding: "JSONRPC",
        protocolVersion: A2A_PROTOCOL_VERSION,
      },
    ],
    provider: { organization: "Delegate", url: origin },
    version: String(agent.spec.version ?? 1),
    capabilities: {
      streaming: true,
      pushNotifications: options.pushNotifications,
      extendedAgentCard: false,
    },
    ...security(origin),
    ...MODES,
    skills: [
      {
        id: agent.slug,
        name: agent.spec.name,
        description,
        tags: ["delegate", "agent"],
      },
    ],
  };
}
