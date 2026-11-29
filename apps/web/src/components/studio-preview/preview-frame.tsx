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
  errorBanner?: boolean;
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
  if (props.source === null) return <FrameEmpty className={props.className} />;
  if (source === null) return <FrameInvalid className={props.className} />;
  return <LiveFrame {...props} source={source} />;
}

function Stage({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return (
    <div
      className={cn(
        "@container relative flex min-h-112 w-full min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-2",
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
    <div className="m-auto flex w-full max-w-md flex-col items-start gap-2 p-6 @md:p-8">
      <p className={cn("eyebrow", tone === "danger" ? "text-danger" : "text-text-subtle")}>
        {eyebrow}
      </p>
      <p className="title-section text-balance">{title}</p>
      <p className="text-sm text-text-muted text-pretty">{body}</p>
      {children}
    </div>
  );
}

function FrameEmpty({ className }: { className?: string | undefined }) {
  return (
    <Stage className={className}>
      <StageMessage
        eyebrow="Preview"
        title="No preview yet"
        body="The first version is not built yet; it appears here as soon as Studio assembles it from your description."
      />
    </Stage>
  );
}

function FrameInvalid({ className }: { className?: string | undefined }) {
  return (
    <Stage className={className}>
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
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-3 py-2 text-sm",
        tone === "info" && "border-border bg-surface text-text-muted",
        tone === "warning" && "border-warning/30 bg-warning-soft text-warning",
        tone === "danger" && "border-danger/30 bg-danger-soft text-danger",
      )}
    >
      <p className="min-w-0 flex-1 basis-48 break-words text-pretty">{children}</p>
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
  errorBanner = true,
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
                className="btn btn-secondary btn-sm"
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
      {error === null || !errorBanner ? null : (
        <Notice
          tone="danger"
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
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
            "block min-h-112 flex-1 transition-opacity duration-200 ease-standard",
            px === null
              ? "h-full w-full"
              : "my-4 h-auto flex-none self-stretch rounded-lg border border-border bg-surface shadow-sm",
            load === "loaded" ? "opacity-100" : "opacity-0",
          )}
          style={px === null ? undefined : { width: `${String(px)}px`, maxWidth: "100%" }}
        />
        {load === "loaded" ? null : (
          <div className="absolute inset-0 flex" aria-live="polite">
            {load === "loading" ? (
              <div className="m-auto flex flex-col items-center gap-3 text-sm text-text-muted">
                <span className="skeleton block h-1.5 w-40 rounded-full" aria-hidden="true" />
                Loading the {source.mode === "preview" ? "preview" : "shared page"}
              </div>
            ) : (
              <StageMessage
                eyebrow="Preview · slow"
                title="This is taking longer than usual"
                body="The page has not finished loading. Studio may be busy or the link may have expired; try loading it again."
              >
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mt-2"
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
