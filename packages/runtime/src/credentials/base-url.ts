import { ConnectorUrlError, validateConnectorUrl } from "../connectors/url";
import { endpointFromFields, type CatalogProvider } from "../providers/catalog";
import { type ResolveDns } from "../tools/fetch";
import { classifyAddress } from "../tools/ip";
import { createPinnedFetch } from "../tools/node-fetch";
import { baseUrlFor, type CredentialValues } from "./validate";

export class CustomBaseUrlError extends Error {
  override readonly name = "CustomBaseUrlError";
}

export const NOT_ALLOWED = "That address is not allowed.";
export const HTTPS_REQUIRED = "Use an https address.";

const LOOPBACK = new Map([
  ["localhost", "127.0.0.1"],
  ["127.0.0.1", "127.0.0.1"],
  ["[::1]", "::1"],
]);

const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

export interface CheckedBaseUrl {
  url: URL;
  addresses: string[];
  loopback: boolean;
}

function parse(raw: string): URL {
  try {
    return new URL(raw.trim());
  } catch {
    throw new CustomBaseUrlError(NOT_ALLOWED);
  }
}

export async function validateCustomBaseUrl(
  raw: string,
  options: { production: boolean; selfHostedOwner: boolean; resolveDns: ResolveDns },
): Promise<CheckedBaseUrl> {
  const parsed = parse(raw);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    throw new CustomBaseUrlError(HTTPS_REQUIRED);
  if (parsed.username !== "" || parsed.password !== "") throw new CustomBaseUrlError(NOT_ALLOWED);
  const loopbackAddress = LOOPBACK.get(parsed.hostname);
  if (loopbackAddress !== undefined) {
    if (!options.selfHostedOwner) throw new CustomBaseUrlError(NOT_ALLOWED);
    parsed.hash = "";
    parsed.search = "";
    return {
      url: new URL(parsed.href.replace(/\/+$/, "")),
      addresses: [loopbackAddress],
      loopback: true,
    };
  }
  let url: URL;
  try {
    url = validateConnectorUrl(parsed.href, { production: false });
  } catch (error) {
    if (error instanceof ConnectorUrlError) throw new CustomBaseUrlError(NOT_ALLOWED);
    throw error;
  }
  if (options.production && url.protocol !== "https:") throw new CustomBaseUrlError(HTTPS_REQUIRED);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = IP_LITERAL.test(url.hostname)
    ? [host]
    : await options.resolveDns(url.hostname).catch(() => []);
  if (addresses.length === 0 || addresses.some((address) => !classifyAddress(address).allowed))
    throw new CustomBaseUrlError(NOT_ALLOWED);
  url.search = "";
  return { url: new URL(url.href.replace(/\/+$/, "")), addresses, loopback: false };
}

export function pinnedFetchFor(
  url: URL,
  addresses: readonly string[],
  options: {
    loopback?: boolean;
    onLookup?: (host: string, addresses: readonly string[]) => void;
  } = {},
): typeof fetch {
  const pinned = createPinnedFetch(
    (host) => {
      options.onLookup?.(host, addresses);
      return Promise.resolve([...addresses]);
    },
    options.loopback === true ? { isAllowedAddress: (address) => addresses.includes(address) } : {},
  );
  return (input, init) => {
    const target = new URL(input instanceof Request ? input.url : input.toString());
    if (target.host !== url.host)
      return Promise.reject(new CustomBaseUrlError(`${target.host} is not the checked endpoint`));
    return pinned(input, init);
  };
}

export async function checkProviderEndpoint(
  provider: CatalogProvider,
  values: CredentialValues,
  options: { production: boolean; selfHostedOwner: boolean; resolveDns: ResolveDns },
): Promise<CheckedBaseUrl | null> {
  if (!endpointFromFields(provider)) return null;
  const target = baseUrlFor(provider, values);
  if (provider.hostSuffixes !== undefined) {
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      throw new CustomBaseUrlError(NOT_ALLOWED);
    }
    if (url.protocol !== "https:") throw new CustomBaseUrlError(HTTPS_REQUIRED);
    if (!provider.hostSuffixes.some((suffix) => url.hostname.endsWith(suffix)))
      throw new CustomBaseUrlError(NOT_ALLOWED);
  }
  return validateCustomBaseUrl(target, options);
}
