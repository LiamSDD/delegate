export interface GitHubAppStatus {
  configured: boolean;
  slug: string | null;
  ownerMode: boolean;
  shipEnabled: boolean;
  sandbox: "local" | "vercel" | "invalid";
}

function Status({ ok, children }: { ok: boolean; children: string }) {
  return <span className={ok ? "badge badge-success" : "badge"}>{children}</span>;
}

export function GitHubAppSetup({ status }: { status: GitHubAppStatus }) {
  const installUrl =
    status.slug === null
      ? null
      : `https://github.com/apps/${encodeURIComponent(status.slug)}/installations/new`;
  return (
    <section aria-labelledby="github-app" className="flex max-w-2xl min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="github-app" className="title-section">
          Available now · Ship-a-PR authorisation
        </h2>
        <p className="text-sm text-text-muted text-pretty">
          Ship-a-PR opens pull requests only through a GitHub App that you create and install on the
          repositories you choose. A visitor gets pull requests only on repositories their own
          connected installation covers; every other repository gets a downloadable patch and test
          report instead.
        </p>
      </div>
      <ul className="flex flex-wrap gap-1.5">
        <li>
          <Status ok={status.shipEnabled}>
            {status.shipEnabled ? "Ship-a-PR on" : "Ship-a-PR off (DELEGATE_SHIP_A_PR)"}
          </Status>
        </li>
        <li>
          <Status ok={status.configured}>
            {status.configured ? "GitHub App configured" : "GitHub App not configured"}
          </Status>
        </li>
        <li>
          <Status ok={status.ownerMode}>
            {status.ownerMode ? "Owner mode: owner install usable" : "Owner mode off"}
          </Status>
        </li>
        <li>
          <Status ok={status.sandbox !== "invalid"}>{`Sandbox: ${status.sandbox}`}</Status>
        </li>
      </ul>
      <ol className="card flex min-w-0 flex-col divide-y divide-border text-sm text-text-muted">
        <li className="px-4 py-3">
          1. Create a GitHub App (Settings → Developer settings → GitHub Apps → New): permissions
          Contents read &amp; write, Pull requests read &amp; write, Metadata read; webhook off.
        </li>
        <li className="px-4 py-3">
          2. Generate a private key and set{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs break-words text-text">
            GITHUB_APP_ID
          </code>
          ,{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs break-words text-text">
            GITHUB_APP_PRIVATE_KEY
          </code>{" "}
          and{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs break-words text-text">
            GITHUB_APP_SLUG
          </code>{" "}
          in the environment (never in the repository).
        </li>
        <li className="px-4 py-3">
          3. Install the App on <span className="text-text">only the repositories</span> Delegate
          may open pull requests on
          {installUrl === null ? (
            "."
          ) : (
            <>
              :{" "}
              <a href={installUrl} target="_blank" rel="noreferrer noopener" className="link">
                install {status.slug}
              </a>
              .
            </>
          )}
        </li>
        <li className="px-4 py-3">
          4. Pull requests also need owner mode and passing tests, and every one waits for your
          approval of the exact diff. Step-by-step:{" "}
          <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs break-words text-text">
            docs/DEPLOY.md
          </code>
          .
        </li>
      </ol>
    </section>
  );
}
