import { classifyAddress, isIpLiteral, type ResolveDns } from "@delegate/runtime/security";

import {
  assertPublicHost,
  validateWebhookUrl,
  WebhookUrlError,
  type WebhookUrlProblem,
} from "../webhooks/url";

export type EmbedUrlProblem =
  "deployment_url_invalid" | "deployment_url_private" | "deployment_url_not_https";

export class EmbedUrlError extends Error {
  override readonly name = "EmbedUrlError";
  constructor(
    readonly problem: EmbedUrlProblem,
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<EmbedUrlProblem, string> = {
  deployment_url_invalid:
    "The deployment address is not allowed: use a plain https address with a host name, no user name or password, and the default port.",
  deployment_url_private:
    "The deployment address is not allowed: its host is local, internal, or resolves to a private, loopback, link-local or metadata address.",
  deployment_url_not_https: "The deployment address must start with https://.",
};

function problemFor(problem: WebhookUrlProblem, host: string | null): EmbedUrlProblem {
  switch (problem) {
    case "https_required":
    case "scheme":
      return "deployment_url_not_https";
    case "blocked_host": {
      const bare = host?.replace(/^\[|\]$/g, "") ?? "";
      if (host !== null && isIpLiteral(host) && classifyAddress(bare).allowed)
        return "deployment_url_invalid";
      return "deployment_url_private";
    }
    case "private_address":
      return "deployment_url_private";
    default:
      return "deployment_url_invalid";
  }
}

function hostOf(raw: string): string | null {
  try {
    return new URL(raw.trim()).hostname;
  } catch {
    return null;
  }
}

function fail(problem: EmbedUrlProblem): never {
  throw new EmbedUrlError(problem, MESSAGES[problem]);
}

export async function validateDeploymentUrl(raw: string, resolveDns: ResolveDns): Promise<URL> {
  let url: URL;
  try {
    url = validateWebhookUrl(raw);
  } catch (error) {
    if (!(error instanceof WebhookUrlError)) throw error;
    return fail(problemFor(error.problem, hostOf(raw)));
  }
  try {
    await assertPublicHost(url, resolveDns);
  } catch (error) {
    if (!(error instanceof WebhookUrlError)) throw error;
    return fail(problemFor(error.problem, url.hostname));
  }
  url.hash = new URL(raw.trim()).hash;
  return url;
}
