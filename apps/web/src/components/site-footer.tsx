import Link from "next/link";

import { Monogram } from "@/components/monogram";
import { isHealthEnabled } from "@/flags";
import { docsHref } from "@/lib/docs/manifest";
import { APP_VERSION, DOCS_URL } from "@/lib/site";
import { CURRENT_MILESTONE, milestoneById } from "@/lib/roadmap";

export const FOOTER_LINKS = [
  { href: DOCS_URL, label: "Docs" },
  { href: docsHref("docs/ARCHITECTURE.md"), label: "Architecture" },
  { href: docsHref("docs/SECURITY.md"), label: "Security" },
] as const;

export function SiteFooter() {
  const milestone = milestoneById(CURRENT_MILESTONE);
  return (
    <footer data-print="hide" className="border-t border-border">
      <div className="page grid grid-cols-1 gap-4 py-6 text-sm text-text-muted md:grid-cols-[1fr_auto_1fr] md:items-center">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Monogram className="size-4" />
          <span className="font-serif text-base leading-none font-medium text-text">Delegate</span>
          <span className="text-xs text-text-subtle tabular">
            v{APP_VERSION} · {milestone.id} {milestone.title}
          </span>
        </div>
        <p className="text-xs">
          <span className="font-medium text-text">$0</span> · keyless by default
        </p>
        <ul className="flex flex-wrap gap-x-4 gap-y-2 md:justify-end">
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
