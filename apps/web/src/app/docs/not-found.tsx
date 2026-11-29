import Link from "next/link";

export default function DocsNotFound() {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-6 py-8 text-center sm:py-16">
      <span className="badge tabular">Docs · 404</span>
      <div className="flex flex-col items-center gap-3">
        <h1 className="title-page">There is no docs page at this address</h1>
        <p className="lead">
          The page may have moved, or the link is mistyped. Every page is listed in the menu, and
          search covers every title and heading.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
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
