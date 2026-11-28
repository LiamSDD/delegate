import type { ReactNode } from "react";

export const inputClass =
  "h-9 w-full min-w-0 rounded-md border border-border bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus-visible:border-border-strong focus-visible:outline-none aria-[invalid=true]:border-danger";
export const textareaClass =
  "min-h-24 w-full min-w-0 rounded-md border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-subtle focus-visible:border-border-strong focus-visible:outline-none aria-[invalid=true]:border-danger";
export const primaryButton =
  "inline-flex h-9 items-center justify-center rounded-md bg-text px-4 text-sm font-medium text-surface hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";
export const quietButton =
  "inline-flex h-8 items-center justify-center rounded-md border border-border px-3 text-sm text-text-muted hover:border-border-strong hover:text-text disabled:opacity-50";
export const toneClass = {
  ok: "border-success/40 bg-success-soft text-success",
  warn: "border-warning/40 bg-warning-soft text-warning",
  error: "border-danger/40 bg-danger-soft text-danger",
} as const;

export function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p id={id} className="text-xs text-danger" role="alert">
      {message}
    </p>
  );
}

export function Section({
  id,
  title,
  lede,
  children,
}: {
  id: string;
  title: string;
  lede: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-5 border-t border-border pt-8"
    >
      <div className="flex max-w-2xl flex-col gap-2">
        <h2 id={id} className="text-lg font-medium text-text">
          {title}
        </h2>
        <p className="text-sm text-pretty text-text-muted">{lede}</p>
      </div>
      {children}
    </section>
  );
}

export function Check({
  id,
  label,
  detail,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-3 text-sm text-text">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-current"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="break-words">{label}</span>
        {detail === undefined ? null : (
          <span className="text-xs text-pretty text-text-subtle">{detail}</span>
        )}
      </span>
    </label>
  );
}
