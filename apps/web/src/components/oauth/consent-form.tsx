"use client";

import { useState } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";

export interface ConsentFormProps {
  params: Record<string, string>;
}

type Phase = { kind: "idle" } | { kind: "sending" } | { kind: "failed"; message: string };

const DecisionReplySchema = z.union([
  z.object({ redirectTo: z.string() }),
  z.object({ message: z.string() }),
  z.object({ error_description: z.string() }),
]);

function readReply(value: unknown): { redirectTo: string } | { message: string } {
  const parsed = DecisionReplySchema.safeParse(value);
  if (!parsed.success) return { message: "Delegate could not record the decision. Try again." };
  if ("redirectTo" in parsed.data) return { redirectTo: parsed.data.redirectTo };
  if ("message" in parsed.data) return { message: parsed.data.message };
  return { message: parsed.data.error_description };
}

export function ConsentForm({ params }: ConsentFormProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  async function decide(decision: "approve" | "deny") {
    setPhase({ kind: "sending" });
    try {
      const response = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...params, decision }),
      });
      const reply = readReply(await response.json());
      if ("redirectTo" in reply) {
        window.location.assign(reply.redirectTo);
        return;
      }
      setPhase({ kind: "failed", message: reply.message });
    } catch {
      setPhase({ kind: "failed", message: "Delegate could not be reached. Try again." });
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={phase.kind === "sending"}
          onClick={() => {
            void decide("approve");
          }}
        >
          Allow access
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={phase.kind === "sending"}
          onClick={() => {
            void decide("deny");
          }}
        >
          Decline
        </Button>
      </div>
      <p
        aria-live="polite"
        className={
          phase.kind === "failed"
            ? "min-h-5 text-sm text-danger"
            : "min-h-5 text-sm text-text-muted"
        }
      >
        {phase.kind === "sending" ? "Recording your decision…" : null}
        {phase.kind === "failed" ? phase.message : null}
      </p>
    </div>
  );
}
