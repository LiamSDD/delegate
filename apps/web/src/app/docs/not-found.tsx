import Link from "next/link";

export default function DocsNotFound() {
  return (
    <div className="flex max-w-prose flex-col gap-3">
      <p className="eyebrow">Docs · 404</p>
      <h1 className="font-serif text-display-sm tracking-display text-balance text-text">
        There is no docs page at this address
      </h1>
      <p className="text-base text-text-muted text-pretty">
        The page may have moved, or the link is mistyped. Every page is listed in the menu, and
        search covers every title and heading.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link href="/docs" className="btn btn-primary">
          Docs home
        </Link>
        <Link href="/docs/architecture/adr" className="btn btn-ghost">
          Decision records
        </Link>
      </div>
    </div>
  );
}
