"use client";

import { useState } from "react";

import { CodeTierEntry } from "../studio-code/code-tier-entry";

export const BACKEND_NOTE_COPY = {
  title: "Accounts, file storage and a server database need a code build",
  body: "This project is a static site built from the kit. Its records stay in each visitor's browser and CSV datasets are built into the pages, so there is no database, user list, file storage or connected service to manage here. To get them, write the app as code: Delegate builds a real project in a sandbox with its own Data API, users and storage.",
} as const;

export function BackendNote({ brief, codeTier }: { brief: string; codeTier: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-labelledby="backend-note" className="card flex min-w-0 flex-col gap-3 p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id="backend-note" className="title-card">
          {BACKEND_NOTE_COPY.title}
        </h3>
        <p className="text-sm text-text-muted text-pretty">{BACKEND_NOTE_COPY.body}</p>
      </div>
      {codeTier ? (
        open ? (
          <div className="animate-fade-in">
            <CodeTierEntry initialBrief={brief} />
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-secondary btn-sm self-start"
            onClick={() => {
              setOpen(true);
            }}
          >
            Build this as code
          </button>
        )
      ) : (
        <p className="text-xs text-text-subtle">Code builds are switched off on this deployment.</p>
      )}
    </section>
  );
}
