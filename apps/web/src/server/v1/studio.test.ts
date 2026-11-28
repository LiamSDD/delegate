import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  EMBED_ACTIVATION_STATES,
  EMBED_KINDS as CONTRACT_EMBED_KINDS,
  EMBED_MAX_ORIGINS,
  EMBED_STATUSES as CONTRACT_EMBED_STATUSES,
  STUDIO_CHANGE_MAX_CHARS,
  STUDIO_CODE_TEMPLATE_IDS,
  STUDIO_PROMPT_MAX_CHARS,
} from "@delegate/sdk/contract";
import {
  CODE_LIMITS,
  CODE_TEMPLATE_IDS,
  EMBED_KINDS,
  EMBED_LIMITS,
  EMBED_STATUSES,
  STUDIO_API_ERROR_CODES,
  STUDIO_LIMITS,
} from "@delegate/studio";
import { describe, expect, it } from "vitest";

import type { EmbedActivationState } from "../studio/embeds";
import { studioErrorCode } from "./studio";

describe("the v1 Studio contract and the Studio package", () => {
  it("agree on template ids, embed kinds, statuses, states and limits", () => {
    expect([...STUDIO_CODE_TEMPLATE_IDS]).toEqual(
      CODE_TEMPLATE_IDS.filter((id) => id !== "next-fullstack"),
    );
    expect([...CONTRACT_EMBED_KINDS]).toEqual([...EMBED_KINDS]);
    expect([...CONTRACT_EMBED_STATUSES]).toEqual([...EMBED_STATUSES]);
    const states: readonly EmbedActivationState[] = EMBED_ACTIVATION_STATES;
    expect(states).toHaveLength(7);
    expect(EMBED_MAX_ORIGINS).toBe(EMBED_LIMITS.maxOrigins);
    expect(STUDIO_PROMPT_MAX_CHARS).toBe(
      Math.max(STUDIO_LIMITS.briefChars, CODE_LIMITS.briefChars),
    );
    expect(STUDIO_CHANGE_MAX_CHARS).toBe(
      Math.max(STUDIO_LIMITS.changeRequestChars, CODE_LIMITS.changeRequestChars),
    );
  });

  it("maps every Studio error code to a v1 code whose status class matches", () => {
    const statuses: Record<string, number[]> = {
      not_available: [404, 503],
      sandbox_quota: [403, 429],
      invalid_request: [400, 409, 413, 422],
    };
    for (const code of STUDIO_API_ERROR_CODES)
      for (const status of statuses[code] ?? [409, 422, 429, 503]) {
        const mapped = studioErrorCode(status, code);
        expect(API_ERROR_CODES, `${code} ${String(status)}`).toContain(mapped);
      }
    expect(studioErrorCode(404, "not_available")).toBe("not_found");
    expect(studioErrorCode(503, "not_available")).toBe("unavailable");
    expect(studioErrorCode(429, "embed_limit")).toBe("limit_reached");
    expect(studioErrorCode(409, "run_active")).toBe("conflict");
    expect(studioErrorCode(503, "public_origin_unset")).toBe("unavailable");
    expect(studioErrorCode(422, "deployment_url_private")).toBe("deployment_url_private");
    expect(studioErrorCode(422, "invalid_request")).toBe("invalid_request");
    expect(API_ERROR_STATUS[studioErrorCode(422, "invalid_request")]).toBe(400);
    expect(studioErrorCode(418, "something_new")).toBe("invalid_request");
    expect(studioErrorCode(502, "something_new")).toBe("unavailable");
  });
});
