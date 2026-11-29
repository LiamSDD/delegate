export function StudioPartPending({ part }: { part: string }) {
  return (
    <p className="card-muted px-3 py-2.5 text-sm text-text-muted text-pretty">
      {part} is not built yet. Nothing is shown here rather than a sample.
    </p>
  );
}
