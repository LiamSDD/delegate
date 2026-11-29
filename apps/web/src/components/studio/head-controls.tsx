"use client";

import type { Version } from "@delegate/studio";
import { Redo2, Undo2 } from "lucide-react";
import { useEffect, useRef } from "react";

import type { HeadMoves } from "@/lib/studio/workbench-model";

export type HeadMove = "undo" | "redo";

export const CHECKPOINT_COPY =
  "Every build, edit and restore is kept as a checkpoint. Undo and redo move between them and never use a version; Restore makes a new one.";

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

export function useUndoShortcut(handlers: { undo: () => void; redo: () => void }) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.defaultPrevented) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      if (typing(event.target)) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) latest.current.redo();
      else latest.current.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}

export function UndoKeys({ undo, redo }: { undo: () => void; redo: () => void }) {
  useUndoShortcut({ undo, redo });
  return null;
}

function title(direction: HeadMove, target: Version | null, blocked: string | null): string {
  if (blocked !== null) return blocked;
  if (target === null)
    return direction === "undo" ? "Nothing earlier to go back to" : "Nothing to redo";
  const keys = direction === "undo" ? "Ctrl + Z" : "Ctrl + Shift + Z";
  return `${direction === "undo" ? "Undo: back to" : "Redo: forward to"} v${String(target.number)} (${keys}). Free: no version is used.`;
}

export function HeadControls({
  moves,
  blocked,
  moving,
  onMove,
}: {
  moves: HeadMoves;
  blocked: string | null;
  moving: HeadMove | null;
  onMove: (direction: HeadMove) => void;
}) {
  return (
    <div role="group" aria-label="Undo and redo" className="flex shrink-0 items-center">
      {(["undo", "redo"] as const).map((direction) => {
        const target = direction === "undo" ? moves.undo : moves.redo;
        const Icon = direction === "undo" ? Undo2 : Redo2;
        const label = title(direction, target, blocked);
        return (
          <button
            key={direction}
            type="button"
            aria-label={label}
            title={label}
            aria-disabled={target === null || blocked !== null || moving !== null}
            onClick={() => {
              if (target !== null && blocked === null && moving === null) onMove(direction);
            }}
            className="btn btn-ghost btn-sm btn-icon text-text-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
          >
            {moving === direction ? (
              <span
                aria-hidden="true"
                className="size-3.5 rounded-full border-[1.5px] border-current/30 border-t-current motion-safe:animate-spin"
              />
            ) : (
              <Icon aria-hidden="true" />
            )}
          </button>
        );
      })}
    </div>
  );
}
