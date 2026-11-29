import type { ReactNode } from "react";

export function SectionHeading({
  label,
  title,
  id,
  children,
}: {
  label: string;
  title: string;
  id: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex max-w-2xl flex-col gap-2">
      <p className="eyebrow">{label}</p>
      <h2 id={id} className="font-serif text-display-sm tracking-display text-balance">
        {title}
      </h2>
      {children === undefined ? null : (
        <p className="mt-1 text-base text-text-muted text-pretty">{children}</p>
      )}
    </div>
  );
}
