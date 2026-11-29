import { z } from "zod";

import { jsonInit, requestJson, type RequestResult } from "../client-request";

export const AUTOMATION_PATH = "/api/settings/automation";

const AutomationReplySchema = z.object({
  automation: z.object({ autoApprovePlans: z.boolean() }),
});

export async function saveAutoApprovePlans(next: boolean): Promise<RequestResult<boolean>> {
  const result = await requestJson(
    AUTOMATION_PATH,
    AutomationReplySchema,
    jsonInit("PUT", { autoApprovePlans: next }),
  );
  return result.ok ? { ok: true, data: result.data.automation.autoApprovePlans } : result;
}
