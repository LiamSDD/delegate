import { describe, expect, it } from "vitest";

import { STUDIO } from "@/flags";

import { workbenchFeatures } from "./workbench-features";

describe("workbenchFeatures", () => {
  it("passes every shipped Ship option to the workbench, public links included", () => {
    expect(workbenchFeatures({ NODE_ENV: "production" })).toEqual({
      ai: STUDIO.aiGateway,
      sharing: STUDIO.sharing,
      pullRequests: STUDIO.pullRequests,
      embeds: STUDIO.embeds,
      publicLinks: STUDIO.publicLinks,
      hosting: STUDIO.hosting,
      projectData: STUDIO.projectData,
      integrations: STUDIO.integrations,
      appUsers: STUDIO.appUsers,
      appStorage: STUDIO.appStorage,
      hostedApps: STUDIO.hosting && STUDIO.hostedApps,
      codeTier: STUDIO.codeTier,
    });
    expect(workbenchFeatures({ NODE_ENV: "production" }).publicLinks).toBe(true);
  });

  it("turns every option off with the Studio kill switch", () => {
    expect(
      Object.values(workbenchFeatures({ NODE_ENV: "production", DELEGATE_STUDIO: "0" })),
    ).toEqual([false, false, false, false, false, false, false, false, false, false, false, false]);
  });
});
