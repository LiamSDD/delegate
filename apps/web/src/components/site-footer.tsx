import Link from "next/link";

import { Monogram } from "@/components/monogram";
import { isHealthEnabled } from "@/flags";
import { docsHref } from "@/lib/docs/manifest";
import { APP_VERSION, displayVersion, DOCS_URL } from "@/lib/site";

export const FOOTER_LINKS = [
  { href: DOCS_URL, label: "Docs" },
  { href: docsHref("docs/ARCHITECTURE.md"), label: "Architecture" },
  { href: docsHref("docs/SECURITY.md"), label: "Security" },
] as const;

export function SiteFooter({ version = displayVersion(APP_VERSION) }: { version?: string | null }) {
  return (
    <footer data-print="hide" className="mt-auto border-t border-border">
      <div className="page flex flex-col gap-3 py-4 text-xs text-text-subtle sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Monogram className="size-3.5" />
          <span className="font-serif text-sm leading-none font-medium text-text">Delegate</span>
          {version === null ? null : (
            <>
              <span className="tabular">v{version}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>
            <span className="font-medium text-text-muted">$0</span>, keyless by default
          </span>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {isHealthEnabled(process.env, "statusPage") ? (
            <li>
              <Link href="/status" className="transition-colors hover:text-text">
                Model status
              </Link>
            </li>
          ) : null}
          {FOOTER_LINKS.map((link) => (
            <li key={link.label}>
              <Link href={link.href} className="transition-colors hover:text-text">
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
