import { CompareShell } from "@/components/run/compare-view";

export default function CompareLoading() {
  return (
    <CompareShell>
      <div role="status" aria-live="polite" className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="eyebrow">Run compare</p>
          <span className="sr-only">Loading both event logs…</span>
          <div aria-hidden="true" className="skeleton h-9 w-2/3" />
        </div>
        <div aria-hidden="true" className="skeleton h-5 w-full max-w-xl" />
        <div aria-hidden="true" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="skeleton h-24 rounded-lg" />
          <div className="skeleton h-24 rounded-lg" />
        </div>
        <div aria-hidden="true" className="mt-4 skeleton h-72 rounded-lg" />
        <div aria-hidden="true" className="mt-4 skeleton h-40 rounded-lg" />
      </div>
    </CompareShell>
  );
}
