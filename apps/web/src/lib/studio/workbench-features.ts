import type { WorkbenchFeatures } from "@/components/studio/workbench";
import { isStudioEnabled } from "@/flags";

type Env = Record<string, string | undefined>;

export function workbenchFeatures(env: Env = process.env): Required<WorkbenchFeatures> {
  return {
    ai: isStudioEnabled(env, "aiGateway"),
    sharing: isStudioEnabled(env, "sharing"),
    pullRequests: isStudioEnabled(env, "pullRequests"),
    embeds: isStudioEnabled(env, "embeds"),
    publicLinks: isStudioEnabled(env, "publicLinks"),
    hosting: isStudioEnabled(env, "hosting"),
    projectData: isStudioEnabled(env, "projectData"),
    integrations: isStudioEnabled(env, "integrations"),
    appUsers: isStudioEnabled(env, "appUsers"),
    appStorage: isStudioEnabled(env, "appStorage"),
    hostedApps: isStudioEnabled(env, "hosting") && isStudioEnabled(env, "hostedApps"),
    codeTier: isStudioEnabled(env, "codeTier"),
  };
}
