export function StudioPartPending({ part }: { part: string }) {
  return (
    <p className="rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm text-text-muted">
      {part} is not built yet. Nothing is shown here rather than a sample.
    </p>
  );
}
