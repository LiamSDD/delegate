"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";

import type { HostMessage } from "@delegate/studio";

import {
  createBridgeHost,
  hostMessage,
  type BridgeCallbacks,
  type BridgeScope,
  type HostMessageBody,
} from "./bridge-host";

function scopeKey(scope: BridgeScope | null): string {
  if (scope === null) return "";
  return scope.mode === "preview" ? `p:${scope.projectId}:${scope.token}` : `s:${scope.slug}`;
}

function scopeFromKey(key: string): BridgeScope | null {
  const [kind, first, second] = key.split(":");
  if (kind === "p" && first !== undefined && second !== undefined)
    return { mode: "preview", projectId: first, token: second };
  if (kind === "s" && first !== undefined) return { mode: "hosted", slug: first };
  return null;
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function postToFrame(frame: HTMLIFrameElement | null, message: HostMessage): void {
  frame?.contentWindow?.postMessage(message, "*");
}

export function usePreviewBridge(
  frameRef: RefObject<HTMLIFrameElement | null>,
  scope: BridgeScope | null,
  callbacks: BridgeCallbacks,
): { send: (message: HostMessageBody) => void } {
  const latest = useRef(callbacks);
  useEffect(() => {
    latest.current = callbacks;
  });
  const key = scopeKey(scope);

  useEffect(() => {
    const current = scopeFromKey(key);
    if (current === null) return undefined;
    const host = createBridgeHost({
      scope: current,
      storage: browserStorage,
      fetch: (input, init) => window.fetch(input, init),
      post: (message) => {
        postToFrame(frameRef.current, message);
      },
      callbacks: {
        onReady: (message) => latest.current.onReady?.(message),
        onNavigated: (path) => latest.current.onNavigated?.(path),
        onSelected: (target) => latest.current.onSelected?.(target),
        onError: (error) => latest.current.onError?.(error),
        onProbe: (probe) => latest.current.onProbe?.(probe),
        onFormSubmitted: (form) => latest.current.onFormSubmitted?.(form),
        onLinkOpen: (link) => latest.current.onLinkOpen?.(link),
      },
    });
    const listener = (event: MessageEvent) => {
      host.receive(
        { source: event.source, origin: event.origin, data: event.data as unknown },
        frameRef.current?.contentWindow ?? null,
      );
    };
    window.addEventListener("message", listener);
    return () => {
      window.removeEventListener("message", listener);
    };
  }, [frameRef, key]);

  const send = useCallback(
    (message: HostMessageBody) => {
      postToFrame(frameRef.current, hostMessage(message));
    },
    [frameRef],
  );
  return { send };
}
