import { createFetcher, createPinnedFetch } from "@delegate/runtime/security";
import { systemResolveDns } from "@delegate/runtime/server";
import { GUIDANCE_LIMITS } from "@delegate/studio";

import { apiDeps } from "./deps";
import type { SkillFetch, WorkspaceProfileDeps } from "./workspace-profile-api";

export const fetchSkillPage: SkillFetch = async (url, signal) => {
  const fetcher = createFetcher({
    fetchImpl: createPinnedFetch(systemResolveDns, {
      maxResponseBytes: GUIDANCE_LIMITS.importBytes,
    }),
    resolveDns: systemResolveDns,
    maxBytes: GUIDANCE_LIMITS.importBytes,
    maxPages: 1,
    timeoutMs: 10_000,
  });
  const page = await fetcher.fetch({
    url,
    signal,
    respectRobots: true,
    accept: "text/markdown, text/plain;q=0.9, text/html;q=0.8",
  });
  if (page.status < 200 || page.status >= 300)
    throw new Error(`The page answered HTTP ${String(page.status)}`);
  return { contentType: page.contentType, text: page.text, finalUrl: page.finalUrl };
};

export function workspaceProfileDeps(): WorkspaceProfileDeps {
  return { api: apiDeps(), fetchSkill: fetchSkillPage };
}
