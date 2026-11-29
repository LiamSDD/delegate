import type { ReactNode } from "react";

export const inputClass = "field";
export const textareaClass = "field field-area";
export const primaryButton = "btn btn-primary";
export const secondaryButton = "btn btn-secondary";
export const quietButton = "btn btn-secondary btn-sm";
export const ghostButton = "btn btn-ghost btn-sm";
export const dangerButton = "btn btn-danger btn-sm";
export const toneClass = {
  ok: "border-success/30 bg-success-soft text-success",
  warn: "border-warning/30 bg-warning-soft text-warning",
  error: "border-danger/30 bg-danger-soft text-danger",
} as const;
export const noticeClass = "rounded-lg border px-3 py-2 text-sm text-pretty break-words";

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
      className="card @container flex min-w-0 scroll-mt-6 flex-col gap-5 p-5"
    >
      <div className="flex max-w-2xl flex-col gap-1">
        <h2 id={id} className="title-section">
          {title}
        </h2>
        <p className="text-sm text-pretty text-text-muted">{lede}</p>
      </div>
      {children}
    </section>
  );
}

export function OptionCard({
  id,
  name,
  checked,
  onChange,
  children,
}: {
  id: string;
  name: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border bg-surface p-3 text-sm transition-[border-color,box-shadow] ${
        checked
          ? "border-ink shadow-xs ring-1 ring-ink"
          : "border-border hover:border-border-strong"
      }`}
    >
      <input
        id={id}
        type="radio"
        name={name}
        className="mt-0.5 size-4 shrink-0 accent-ink"
        checked={checked}
        onChange={onChange}
      />
      <span className="flex min-w-0 flex-col gap-0.5 text-pretty text-text">{children}</span>
    </label>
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
    <label
      htmlFor={id}
      className="flex items-start gap-2 text-sm text-text has-[:disabled]:cursor-not-allowed"
    >
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-accent disabled:opacity-60"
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
