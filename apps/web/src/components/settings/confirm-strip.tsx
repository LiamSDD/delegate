import { cn } from "@/lib/utils";

export function ConfirmStrip({
  message,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  message: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={confirmLabel}
      className={cn(
        "flex min-w-0 animate-fade-in flex-col gap-3 rounded-lg border p-3 @lg:flex-row @lg:items-center",
        "border-danger/30 bg-danger-soft/50",
      )}
    >
      <p className="min-w-0 flex-1 text-sm text-text text-pretty">{message}</p>
      <div className="flex shrink-0 flex-wrap gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={onConfirm}>
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </div>
  );
}
