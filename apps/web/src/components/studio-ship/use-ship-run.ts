"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { SETTLED_SHIP_STATES, type ShipRunView } from "@/lib/studio-ship/run-view";

import { decideShip, shipRun } from "./client";

export interface ShipRunHandle {
  view: ShipRunView | null;
  error: string | null;
  busy: boolean;
  follow: (runId: string) => void;
  decide: (decision: "approved" | "rejected") => void;
  clear: () => void;
}

export function useShipRun(options: { pollMs?: number } = {}): ShipRunHandle {
  const pollMs = options.pollMs ?? 1_500;
  const [runId, setRunId] = useState<string | null>(null);
  const [view, setView] = useState<ShipRunView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (runId === null) return;
    let active = true;
    const tick = async () => {
      const result = await shipRun(runId);
      if (!active) return;
      if (!result.ok) {
        setError(result.message);
        timer.current = setTimeout(() => void tick(), pollMs * 4);
        return;
      }
      setError(null);
      setView(result.data);
      if (SETTLED_SHIP_STATES.has(result.data.state)) return;
      timer.current = setTimeout(
        () => void tick(),
        result.data.state === "awaiting_approval" ? pollMs * 2 : pollMs,
      );
    };
    void tick();
    return () => {
      active = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [pollMs, runId]);

  const follow = useCallback((next: string) => {
    setView(null);
    setError(null);
    setRunId(next);
  }, []);

  const decide = useCallback(
    (decision: "approved" | "rejected") => {
      const current = view;
      if (current?.request === null || current === null) return;
      setBusy(true);
      void decideShip(current.runId, { decision, specHash: current.request.specHash }).then(
        (result) => {
          setBusy(false);
          if (!result.ok) setError(result.message);
          else setView(result.data);
        },
      );
    },
    [view],
  );

  const clear = useCallback(() => {
    setRunId(null);
    setView(null);
    setError(null);
  }, []);

  return { view, error, busy, follow, decide, clear };
}
