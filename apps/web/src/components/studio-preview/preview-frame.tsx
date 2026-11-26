"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  BRIDGE_CHANNEL,
  BRIDGE_VERSION,
  STUDIO_COPY,
  type FrameMessage,
  type FrameSource,
} from "@delegate/studio";

import type { ExternalLink } from "@/lib/studio-preview/bridge-host";
import {
  bridgeScope,
  FRAME_PERMISSIONS,
  FRAME_REFERRER_POLICY,
  FRAME_SANDBOX,
  FRAME_SLOW_LOAD_MS,
  FRAME_WIDTHS,
  frameSrc,
  frameTitle,
  isKitNewer,
  msUntilRefresh,
  parseFrameSource,
  renderedKitVersion,
  type FrameWidth,
} from "@/lib/studio-preview/frame";
import { usePreviewBridge } from "@/lib/studio-preview/use-preview-bridge";
import { actionButton } from "@/components/run/primitives";
import { cn } from "@/lib/utils";

import { LinkInterstitial } from "./link-interstitial";

export interface PreviewFrameProps {
  source: FrameSource | null;
  path: string;
  width: FrameWidth;
  selectable: boolean;
  highlight?: { pageId: string; blockId: string | null };
  onMessage?: (message: FrameMessage) => void;
  versionKitVersion?: string;
  currentKitVersion?: string;
  onBundleExpired?: () => void;
  className?: string;
}

type LoadState = "loading" | "loaded" | "slow";

type FrameMessageBody = FrameMessage extends infer T
  ? T extends FrameMessage
    ? Omit<T, "channel" | "v">
    : never
  : never;

export function PreviewFrame(props: PreviewFrameProps) {
  const source = useMemo(() => parseFrameSource(props.source), [props.source]);
  if (props.source === null) return <FrameEmpty />;
  if (source === null) return <FrameInvalid />;
  return <LiveFrame {...props} source={source} />;
}

function Stage({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return (
    <div
      className={cn(
        "relative flex min-h-[28rem] w-full flex-col overflow-hidden rounded-lg border border-border bg-surface-2",
        className,
      )}
    >
      {children}
    </div>
  );
}

function StageMessage({
  eyebrow,
  title,
  body,
  tone = "neutral",
  children,
}: {
  eyebrow: string;
  title: string;
  body: string;
  tone?: "neutral" | "danger";
  children?: ReactNode;
}) {
  return (
    <div className="m-auto flex max-w-md flex-col items-start gap-2 p-8">
      <p
        className={cn(
          "font-mono text-2xs tracking-label uppercase",
          tone === "danger" ? "text-danger" : "text-text-subtle",
        )}
      >
        {eyebrow}
      </p>
      <p className="text-md font-medium text-balance">{title}</p>
      <p className="text-sm text-text-muted text-pretty">{body}</p>
      {children}
    </div>
  );
}

function FrameEmpty() {
  return (
    <Stage>
      <StageMessage
        eyebrow="Preview"
        title="No preview yet"
        body="The first version is not built yet. It appears here as soon as code has assembled it from your description, before any model has written a word."
      />
    </Stage>
  );
}

function FrameInvalid() {
  return (
    <Stage>
      <StageMessage
        tone="danger"
        eyebrow="Preview · error"
        title="This preview cannot be shown"
        body="The preview address Studio received is not one it serves, so nothing was loaded. Reload the page to fetch it again."
      />
    </Stage>
  );
}

function Notice({
  tone,
  children,
  action,
}: {
  tone: "info" | "warning" | "danger";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex items-start justify-between gap-3 border-b px-3 py-2 text-sm",
        tone === "info" && "border-border bg-surface text-text-muted",
        tone === "warning" && "border-warning/30 bg-warning-soft text-warning",
        tone === "danger" && "border-danger/30 bg-danger-soft text-danger",
      )}
    >
      <p className="text-pretty">{children}</p>
      {action}
    </div>
  );
}

function LiveFrame({
  source,
  path,
  width,
  selectable,
  highlight,
  onMessage,
  versionKitVersion,
  currentKitVersion,
  onBundleExpired,
  className,
}: PreviewFrameProps & { source: FrameSource }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [framePath, setFramePath] = useState(path);
  const [requestedPath, setRequestedPath] = useState(path);
  const [srcPath, setSrcPath] = useState(path);
  if (path !== requestedPath) {
    setRequestedPath(path);
    if (path !== framePath) {
      setFramePath(path);
      setSrcPath(path);
    }
  }
  const [attempt, setAttempt] = useState(0);
  const src = frameSrc(source, srcPath);
  const frameKey = `${src}#${String(attempt)}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [slowKey, setSlowKey] = useState<string | null>(null);
  const load: LoadState =
    loadedKey === frameKey ? "loaded" : slowKey === frameKey ? "slow" : "loading";
  const [reported, setReported] = useState<{
    key: string;
    message: string;
    line?: number;
  } | null>(null);
  const error = reported?.key === frameKey ? reported : null;
  const [expiredFor, setExpiredFor] = useState<string | null>(null);
  const expiresAt = source.bundle.expiresAt;
  const expired = expiredFor === expiresAt;
  const [link, setLink] = useState<ExternalLink | null>(null);
  const title = frameTitle(source, srcPath);
  const kitUpdated = isKitNewer(renderedKitVersion(source, currentKitVersion), versionKitVersion);
  const message = (body: FrameMessageBody) => {
    onMessage?.({ channel: BRIDGE_CHANNEL, v: BRIDGE_VERSION, ...body });
  };

  const { send } = usePreviewBridge(frame, bridgeScope(source), {
    onReady: (ready) => {
      setFramePath(ready.path);
      message({ type: "ready", ...ready });
    },
    onNavigated: (next) => {
      setFramePath(next);
      message({ type: "navigated", path: next });
    },
    onSelected: (target) => {
      message({ type: "selected", ...target });
    },
    onError: (failure) => {
      setReported({ key: frameKey, ...failure });
      message({ type: "error", ...failure });
    },
    onProbe: (probe) => {
      message({ type: "probe", probe });
    },
    onFormSubmitted: (form) => {
      message({ type: "form.submitted", ...form });
    },
    onLinkOpen: setLink,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSlowKey(frameKey);
    }, FRAME_SLOW_LOAD_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [frameKey]);

  const refresh = useRef(onBundleExpired);
  useEffect(() => {
    refresh.current = onBundleExpired;
  });
  const refreshes = onBundleExpired !== undefined;
  useEffect(() => {
    const wait = msUntilRefresh(expiresAt, Date.now(), refreshes);
    const timer = window.setTimeout(
      () => {
        setExpiredFor(expiresAt);
        refresh.current?.();
      },
      Math.max(0, Math.min(wait, 2_147_000_000)),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [expiresAt, refreshes]);

  useEffect(() => {
    if (load !== "loaded") return;
    send({ type: "select.mode", enabled: selectable });
  }, [load, selectable, send]);

  useEffect(() => {
    if (load !== "loaded" || highlight === undefined) return;
    send({ type: "highlight", pageId: highlight.pageId, blockId: highlight.blockId });
  }, [load, highlight, send]);

  const px = FRAME_WIDTHS[width].px;
  return (
    <Stage className={className}>
      {kitUpdated ? <Notice tone="info">{STUDIO_COPY.kitUpdated}</Notice> : null}
      {expired ? (
        <Notice
          tone="warning"
          action={
            onBundleExpired === undefined ? (
              <button
                type="button"
                className={actionButton}
                onClick={() => {
                  window.location.reload();
                }}
              >
                Reload
              </button>
            ) : null
          }
        >
          {onBundleExpired === undefined
            ? "This preview link has expired. The page you see still works; reload Studio to keep browsing it."
            : "This preview link expired, so Studio is fetching a fresh one."}
        </Notice>
      ) : null}
      {error === null ? null : (
        <Notice
          tone="danger"
          action={
            <button
              type="button"
              className={actionButton}
              onClick={() => {
                setReported(null);
              }}
            >
              Dismiss
            </button>
          }
        >
          The page reported an error
          {error.line === undefined ? "" : ` on line ${String(error.line)}`}: {error.message}
        </Notice>
      )}
      <div className="relative flex flex-1 justify-center overflow-auto">
        <iframe
          key={frameKey}
          ref={frame}
          src={src}
          title={title}
          sandbox={FRAME_SANDBOX}
          referrerPolicy={FRAME_REFERRER_POLICY}
          allow={FRAME_PERMISSIONS}
          loading="eager"
          data-mode={source.mode}
          data-width={width}
          onLoad={() => {
            setLoadedKey(frameKey);
            send({ type: "init", mode: source.mode, selectable });
          }}
          className={cn(
            "block h-full min-h-[28rem] flex-1 bg-white transition-opacity duration-base ease-standard",
            px === null ? "w-full" : "my-4 flex-none rounded-md border border-border shadow-md",
            load === "loaded" ? "opacity-100" : "opacity-0",
          )}
          style={px === null ? undefined : { width: `${String(px)}px`, maxWidth: "100%" }}
        />
        {load === "loaded" ? null : (
          <div className="absolute inset-0 flex" aria-live="polite">
            {load === "loading" ? (
              <div className="m-auto flex flex-col items-center gap-3 text-sm text-text-muted">
                <span className="relative block h-0.5 w-40 overflow-hidden rounded-full bg-border">
                  <span className="absolute inset-y-0 left-0 w-1/3 animate-pulse rounded-full bg-accent" />
                </span>
                Loading the {source.mode === "preview" ? "preview" : "shared page"}
              </div>
            ) : (
              <StageMessage
                eyebrow="Preview · slow"
                title="This is taking longer than usual"
                body="The page has not finished loading. Studio may be busy, or the link may have expired."
              >
                <button
                  type="button"
                  className={cn(actionButton, "mt-2")}
                  onClick={() => {
                    setAttempt((value) => value + 1);
                  }}
                >
                  Try again
                </button>
              </StageMessage>
            )}
          </div>
        )}
      </div>
      <LinkInterstitial
        link={link}
        mode={source.mode}
        onClose={() => {
          setLink(null);
        }}
      />
    </Stage>
  );
}
