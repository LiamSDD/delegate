import { PageHeader, PageShell } from "@/components/ui/page";

export default function AuditLoading() {
  return (
    <div aria-busy="true" className="min-w-0">
      <PageShell width="wide">
        <PageHeader
          eyebrow={
            <>
              Mission Control <span aria-hidden="true">/</span> Audit log
            </>
          }
          title="Every policy decision, newest first"
          description={<p role="status">Reading the event log…</p>}
        />
        <div className="@container flex flex-col gap-4">
          <div aria-hidden="true" className="tablist w-fit">
            {[12, 18, 15, 26].map((width) => (
              <span
                key={width}
                className="skeleton h-8 rounded-md"
                style={{ width: `${String(width * 4)}px` }}
              />
            ))}
          </div>
          <div aria-hidden="true" className="table-wrap @max-4xl:hidden">
            <div className="h-10 border-b border-border bg-surface-2" />
            {[0, 1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1.4fr)_minmax(0,2fr)_minmax(0,1.2fr)] items-center gap-6 border-b border-border px-3.5 py-3.5 last:border-b-0"
              >
                <span className="skeleton h-3.5 w-28" />
                <span className="skeleton h-5 w-16 rounded-full" />
                <span className="skeleton h-3.5 w-3/4" />
                <span className="skeleton h-3.5 w-5/6" />
                <span className="skeleton h-3.5 w-2/3" />
              </div>
            ))}
          </div>
          <ol aria-hidden="true" className="flex flex-col gap-3 @4xl:hidden">
            {[0, 1, 2, 3].map((row) => (
              <li key={row} className="card flex flex-col gap-2.5 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="skeleton h-5 w-20 rounded-full" />
                  <span className="skeleton h-3.5 w-28" />
                </div>
                <span className="skeleton h-3.5 w-2/3" />
                <span className="skeleton h-3.5 w-5/6" />
                <span className="skeleton h-3.5 w-1/3" />
              </li>
            ))}
          </ol>
        </div>
      </PageShell>
    </div>
  );
}
