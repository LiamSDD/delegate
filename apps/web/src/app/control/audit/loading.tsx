export default function AuditLoading() {
  return (
    <div className="page flex flex-col gap-6 py-8 sm:py-10" aria-busy="true">
      <header className="flex flex-col gap-3">
        <p className="eyebrow">Mission Control / Audit log</p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">
          Every policy decision, newest first
        </h1>
        <p role="status" className="text-sm text-text-muted">
          Reading the event log…
        </p>
      </header>
      <div className="flex flex-col gap-3">
        <div aria-hidden="true" className="flex gap-1">
          {[14, 20, 16, 28].map((width) => (
            <span
              key={width}
              className="skeleton h-8"
              style={{ width: `${String(width * 4)}px` }}
            />
          ))}
        </div>
        <ol aria-hidden="true" className="card flex flex-col">
          {[0, 1, 2, 3].map((row) => (
            <li
              key={row}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] items-center gap-4 border-b border-border px-3 py-3 last:border-b-0"
            >
              <span className="skeleton h-4 w-24" />
              <span className="skeleton h-4 w-2/3" />
              <span className="skeleton h-4 w-20" />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
