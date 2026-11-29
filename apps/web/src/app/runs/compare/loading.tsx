import { CompareShell } from "@/components/run/compare-view";

export default function CompareLoading() {
  return (
    <CompareShell>
      <div role="status" aria-live="polite" className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="eyebrow">Run compare</p>
          <span className="sr-only">Loading both event logs…</span>
          <div aria-hidden="true" className="skeleton h-9 w-2/3 max-w-xl" />
          <div aria-hidden="true" className="skeleton mt-1 h-4 w-full max-w-2xl" />
          <div aria-hidden="true" className="skeleton h-4 w-4/5 max-w-xl" />
        </div>
        <div aria-hidden="true" className="@container">
          <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
            {["A", "B"].map((side) => (
              <div key={side} className="card flex flex-col gap-3 p-4">
                <span className="flex items-center gap-2">
                  <span className="skeleton size-6 rounded-full" />
                  <span className="skeleton h-3.5 w-12" />
                </span>
                <span className="skeleton h-4 w-3/4" />
                <span className="flex gap-1.5">
                  <span className="skeleton h-5.5 w-24 rounded-full" />
                  <span className="skeleton h-5.5 w-20 rounded-full" />
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <span className="skeleton h-6 w-24" />
        <div className="table-wrap flex flex-col">
          <span className="h-10 border-b border-border bg-surface-2" />
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <span
              key={row}
              className="grid grid-cols-[28%_1fr_1fr] gap-4 border-b border-border px-3.5 py-3 last:border-b-0"
            >
              <span className="skeleton h-4 w-20" />
              <span className="skeleton h-4 w-24" />
              <span className="skeleton h-4 w-28" />
            </span>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <span className="skeleton h-6 w-40" />
        <span className="flex gap-2">
          {[0, 1, 2, 3].map((chip) => (
            <span key={chip} className="skeleton h-5.5 w-20 rounded-full" />
          ))}
        </span>
        <span className="skeleton h-40 rounded-lg" />
      </div>
    </CompareShell>
  );
}
