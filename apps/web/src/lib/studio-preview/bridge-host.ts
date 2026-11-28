import {
  acceptFrameMessage,
  AI_GATEWAY_PATH,
  AiGatewayResponseSchema,
  BRIDGE_CHANNEL,
  BRIDGE_STORAGE_KEYS_MAX,
  BRIDGE_STORAGE_VALUE_MAX_CHARS,
  BRIDGE_VERSION,
  HostMessageSchema,
  parseStudioLink,
  storageNamespace,
  type AiCredential,
  type AiGatewayResponse,
  type BridgeSource,
  type BrowserProbe,
  type FrameMessage,
  type HostMessage,
  type StudioLink,
} from "@delegate/studio";

export const BRIDGE_STORAGE_VALUE_MAX_BYTES = 65_536;
export const BRIDGE_AI_IN_FLIGHT_MAX = 2;

export type BridgeScope =
  { mode: "preview"; projectId: string; token: string } | { mode: "hosted"; slug: string };

export interface BridgeStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type ExternalLink = Extract<StudioLink, { kind: "external" | "mailto" | "tel" }>;

export interface BridgeCallbacks {
  onReady?(message: { outputHash: string; path: string }): void;
  onNavigated?(path: string): void;
  onSelected?(target: { pageId: string; blockId: string }): void;
  onError?(error: { message: string; line?: number }): void;
  onProbe?(probe: BrowserProbe): void;
  onFormSubmitted?(form: { blockId: string; fields: string[] }): void;
  onLinkOpen?(link: ExternalLink): void;
}

export interface BridgeHostOptions {
  scope: BridgeScope;
  storage: () => BridgeStorage | null;
  fetch: typeof fetch;
  post: (message: HostMessage) => void;
  callbacks: BridgeCallbacks;
}

export type BridgeDecision =
  | { accepted: false; guard: "bridge:source-or-schema" }
  | {
      accepted: true;
      type: FrameMessage["type"];
      action: "forwarded" | "replied" | "relayed" | "refused";
      guard?: BridgeRefusal;
    };

export type BridgeRefusal =
  | "bridge:storage-unavailable"
  | "bridge:storage-keys"
  | "bridge:storage-size"
  | "bridge:storage-quota"
  | "bridge:ai-busy"
  | "bridge:link-scheme"
  | "bridge:link-internal";

const envelope = { channel: BRIDGE_CHANNEL, v: BRIDGE_VERSION } as const;

export type HostMessageBody = HostMessage extends infer T
  ? T extends HostMessage
    ? Omit<T, "channel" | "v">
    : never
  : never;

export function hostMessage(message: HostMessageBody): HostMessage {
  return HostMessageSchema.parse({ ...envelope, ...message });
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function namespaceOf(scope: BridgeScope): string {
  return scope.mode === "preview"
    ? storageNamespace({ projectId: scope.projectId })
    : storageNamespace({ slug: scope.slug });
}

function credentialOf(scope: BridgeScope): AiCredential {
  return scope.mode === "preview"
    ? { via: "preview", token: scope.token }
    : { via: "publication", slug: scope.slug };
}

function aiFailure(message: string): AiGatewayResponse {
  return { ok: false, error: { code: "output_invalid", message } };
}

export function externalLink(href: string): ExternalLink | null {
  const parsed = parseStudioLink(href);
  if (!parsed.ok) return null;
  const { link } = parsed;
  return link.kind === "external" || link.kind === "mailto" || link.kind === "tel" ? link : null;
}

export interface BridgeHost {
  receive(event: BridgeSource, frameWindow: unknown): BridgeDecision;
  pending(): Promise<void>;
}

export function createBridgeHost(options: BridgeHostOptions): BridgeHost {
  const namespace = namespaceOf(options.scope);
  const inFlight = new Set<Promise<void>>();

  const storedKeys = (storage: BridgeStorage): string[] => {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(namespace) === true) keys.push(key);
    }
    return keys;
  };

  const storageResult = (requestId: string, ok: boolean, value: string | null) => {
    options.post(hostMessage({ type: "storage.result", requestId, ok, value }));
  };

  const storage = (): BridgeStorage | null => {
    try {
      return options.storage();
    } catch {
      return null;
    }
  };

  const storageGet = (requestId: string, key: string): BridgeDecision => {
    const store = storage();
    if (store === null) {
      storageResult(requestId, false, null);
      return refused("storage.get", "bridge:storage-unavailable");
    }
    let value: string | null;
    try {
      value = store.getItem(`${namespace}${key}`);
    } catch {
      storageResult(requestId, false, null);
      return refused("storage.get", "bridge:storage-unavailable");
    }
    const safe = value !== null && value.length <= BRIDGE_STORAGE_VALUE_MAX_CHARS ? value : null;
    storageResult(requestId, true, safe);
    return { accepted: true, type: "storage.get", action: "replied" };
  };

  const storageSet = (requestId: string, key: string, value: string): BridgeDecision => {
    if (byteLength(value) > BRIDGE_STORAGE_VALUE_MAX_BYTES) {
      storageResult(requestId, false, null);
      return refused("storage.set", "bridge:storage-size");
    }
    const store = storage();
    if (store === null) {
      storageResult(requestId, false, null);
      return refused("storage.set", "bridge:storage-unavailable");
    }
    const full = `${namespace}${key}`;
    try {
      const keys = storedKeys(store);
      if (!keys.includes(full) && keys.length >= BRIDGE_STORAGE_KEYS_MAX) {
        storageResult(requestId, false, null);
        return refused("storage.set", "bridge:storage-keys");
      }
      store.setItem(full, value);
    } catch {
      storageResult(requestId, false, null);
      return refused("storage.set", "bridge:storage-quota");
    }
    storageResult(requestId, true, null);
    return { accepted: true, type: "storage.set", action: "replied" };
  };

  const relayAi = async (requestId: string, featureId: string, input: string): Promise<void> => {
    let response: AiGatewayResponse;
    try {
      const reply = await options.fetch(AI_GATEWAY_PATH, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ credential: credentialOf(options.scope), featureId, input }),
      });
      const parsed = AiGatewayResponseSchema.safeParse(await reply.json());
      response = parsed.success
        ? parsed.data
        : aiFailure("The AI service sent an answer this page cannot read.");
    } catch {
      response = aiFailure("The AI service could not be reached. Try again in a moment.");
    }
    options.post(hostMessage({ type: "ai.result", requestId, response }));
  };

  const aiRequest = (requestId: string, featureId: string, input: string): BridgeDecision => {
    if (inFlight.size >= BRIDGE_AI_IN_FLIGHT_MAX) {
      options.post(
        hostMessage({
          type: "ai.result",
          requestId,
          response: {
            ok: false,
            error: {
              code: "invalid_request",
              message: "This page already has AI requests waiting. Try again when they finish.",
            },
          },
        }),
      );
      return refused("ai.request", "bridge:ai-busy");
    }
    const task = relayAi(requestId, featureId, input).finally(() => inFlight.delete(task));
    inFlight.add(task);
    return { accepted: true, type: "ai.request", action: "relayed" };
  };

  const linkOpen = (href: string): BridgeDecision => {
    const parsed = parseStudioLink(href);
    if (!parsed.ok) return refused("link.open", "bridge:link-scheme");
    const link = externalLink(href);
    if (link === null) return refused("link.open", "bridge:link-internal");
    options.callbacks.onLinkOpen?.(link);
    return { accepted: true, type: "link.open", action: "forwarded" };
  };

  const forwarded = (type: FrameMessage["type"]): BridgeDecision => ({
    accepted: true,
    type,
    action: "forwarded",
  });

  return {
    receive(event, frameWindow) {
      const message = acceptFrameMessage(event, frameWindow);
      if (message === null) return { accepted: false, guard: "bridge:source-or-schema" };
      const { callbacks } = options;
      switch (message.type) {
        case "ready":
          callbacks.onReady?.({ outputHash: message.outputHash, path: message.path });
          return forwarded(message.type);
        case "navigated":
          callbacks.onNavigated?.(message.path);
          return forwarded(message.type);
        case "selected":
          callbacks.onSelected?.({ pageId: message.pageId, blockId: message.blockId });
          return forwarded(message.type);
        case "error":
          callbacks.onError?.(
            message.line === undefined
              ? { message: message.message }
              : { message: message.message, line: message.line },
          );
          return forwarded(message.type);
        case "probe":
          callbacks.onProbe?.(message.probe);
          return forwarded(message.type);
        case "form.submitted":
          callbacks.onFormSubmitted?.({ blockId: message.blockId, fields: message.fields });
          return forwarded(message.type);
        case "storage.get":
          return storageGet(message.requestId, message.key);
        case "storage.set":
          return storageSet(message.requestId, message.key, message.value);
        case "ai.request":
          return aiRequest(message.requestId, message.featureId, message.input);
        case "link.open":
          return linkOpen(message.href);
      }
    },
    async pending() {
      await Promise.all([...inFlight]);
    },
  };
}

function refused(type: FrameMessage["type"], guard: BridgeRefusal): BridgeDecision {
  return { accepted: true, type, action: "refused", guard };
}
