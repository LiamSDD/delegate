import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page flex flex-col py-16">
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 text-center">
        <p className="eyebrow tabular" aria-hidden="true">
          404
        </p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">
          This route is not part of Delegate
        </h1>
        <p className="text-base text-text-muted text-pretty">
          The link may be mistyped, or it points at a screen from a later milestone that does not
          exist yet.
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          <Link href="/" className="btn btn-primary">
            Go home
          </Link>
          <Link href="/runs" className="btn btn-ghost">
            Runs
          </Link>
          <Link href="/docs" className="btn btn-ghost">
            Docs
          </Link>
        </div>
      </div>
    </div>
  );
}
