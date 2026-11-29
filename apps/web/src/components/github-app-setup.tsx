import type { ReactNode } from "react";

import { docsHref } from "@/lib/docs/manifest";
import {
  GITHUB_CALLBACK_PATH,
  GITHUB_SETUP_PATH,
  type GithubAppStatus,
} from "@/server/github-app-status";

export const GITHUB_SETUP_DOC = docsHref(
  "docs/guides/github-and-ship-a-pr.md",
  "deployment-checklist",
);

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs break-all text-text">
      {children}
    </code>
  );
}

export function GitHubAppChecklist({
  status,
  origin,
}: {
  status: GithubAppStatus;
  origin: string;
}) {
  return (
    <section aria-labelledby="github-app" className="flex max-w-2xl min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="github-app" className="title-section">
          GitHub App for this deployment
        </h2>
        <p className="text-sm text-text-muted text-pretty">
          Shown only outside production, to whoever runs this deployment. One GitHub App does both
          jobs: Connect GitHub links visitors&apos; installations, and pull requests are opened
          through it. Until all five variables are set, changes fall back to downloadable patches.
        </p>
      </div>
      <ol className="card flex min-w-0 flex-col divide-y divide-border text-sm text-text-muted">
        <li className="flex flex-col gap-1 px-4 py-3">
          <span className="text-text">1. Create the App</span>
          <span className="text-pretty">
            On GitHub: Settings, Developer settings, GitHub Apps, New GitHub App. Permissions:
            Contents read and write, Pull requests read and write, Metadata read. Webhook off.
          </span>
        </li>
        <li className="flex flex-col gap-1 px-4 py-3">
          <span className="text-text">2. Point it back at Delegate</span>
          <span className="text-pretty">
            Callback URL <Code>{`${origin}${GITHUB_CALLBACK_PATH}`}</Code>, Setup URL{" "}
            <Code>{`${origin}${GITHUB_SETUP_PATH}`}</Code> with Redirect on update turned on.
          </span>
        </li>
        <li className="flex flex-col gap-2 px-4 py-3">
          <span className="text-text">3. Set the five variables in the server environment</span>
          <ul className="flex flex-col gap-1.5">
            {status.variables.map((variable) => (
              <li key={variable.name} className="flex min-w-0 flex-wrap items-center gap-2">
                <Code>{variable.name}</Code>
                <span className="text-xs text-text-subtle">{variable.purpose}</span>
                <span className={variable.set ? "badge badge-success ml-auto" : "badge ml-auto"}>
                  {variable.set ? "Set" : "Missing"}
                </span>
              </li>
            ))}
          </ul>
          <span className="text-xs text-text-subtle text-pretty">
            Generate the private key on the App page. Keep every value out of the repository.
          </span>
        </li>
        <li className="flex flex-col gap-1 px-4 py-3">
          <span className="text-text">4. Restart, then connect</span>
          <span className="text-pretty">
            Open Settings, Connections, GitHub, choose Connect GitHub and install the App on only
            the repositories Delegate may open pull requests on. Every pull request still waits for
            approval of the exact diff.{" "}
            <a href={GITHUB_SETUP_DOC} className="link">
              Full guide
            </a>
          </span>
        </li>
      </ol>
    </section>
  );
}
