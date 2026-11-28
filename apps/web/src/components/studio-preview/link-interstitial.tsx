"use client";

import { useEffect, useRef } from "react";

import type { ExternalLink } from "@/lib/studio-preview/bridge-host";
import { actionButton, primaryButton } from "@/components/run/primitives";

export interface LinkInterstitialProps {
  link: ExternalLink | null;
  mode: "preview" | "hosted";
  onClose: () => void;
}

const KIND_LABEL: Record<ExternalLink["kind"], string> = {
  external: "Website",
  mailto: "E-mail address",
  tel: "Phone number",
};

export function interstitialCopy(link: ExternalLink, mode: "preview" | "hosted") {
  const from = mode === "preview" ? "This preview" : "This shared page";
  if (link.kind === "external")
    return {
      title: `Leave for ${link.host}?`,
      body: `${from} wants to open another website. Delegate did not check it. Read the full address before you go on.`,
      action: "Open in a new tab",
    };
  return {
    title: link.kind === "mailto" ? "Write an e-mail?" : "Call this number?",
    body: `${from} wants to hand off to another app on your device. Check the full address first.`,
    action: link.kind === "mailto" ? "Open mail app" : "Open phone app",
  };
}

export function openExternal(link: ExternalLink): void {
  window.open(link.href, "_blank", "noopener,noreferrer");
}

export function LinkInterstitial({ link, mode, onClose }: LinkInterstitialProps) {
  const dialog = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (link !== null && !element.open) element.showModal();
    if (link === null && element.open) element.close();
  }, [link]);

  const copy = link === null ? null : interstitialCopy(link, mode);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="studio-link-title"
      aria-describedby="studio-link-body"
      onClose={onClose}
      onCancel={onClose}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-0 text-text shadow-lg backdrop:bg-overlay"
    >
      {link === null || copy === null ? null : (
        <div className="flex flex-col gap-4 p-5">
          <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
            {KIND_LABEL[link.kind]} · outside Delegate
          </p>
          <h2 id="studio-link-title" className="text-lg font-medium text-balance">
            {copy.title}
          </h2>
          <p id="studio-link-body" className="text-sm text-text-muted text-pretty">
            {copy.body}
          </p>
          <p
            data-testid="studio-link-href"
            className="rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs break-all text-text select-all"
          >
            {link.href}
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className={actionButton} onClick={onClose} autoFocus>
              Stay here
            </button>
            <button
              type="button"
              className={primaryButton}
              onClick={() => {
                openExternal(link);
                onClose();
              }}
            >
              {copy.action}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
