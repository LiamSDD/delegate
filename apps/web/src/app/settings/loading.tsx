import { SettingsShell } from "@/components/settings/settings-frame";

export default function SettingsLoading() {
  return (
    <SettingsShell busy>
      <header aria-hidden="true" className="flex flex-col gap-3">
        <span className="skeleton h-9 w-2/3" />
        <span className="skeleton h-4 w-full" />
      </header>
      <p role="status" className="text-sm text-text-subtle">
        Reading your workspace…
      </p>
      <div aria-hidden="true" className="card flex flex-col">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
            <span className="skeleton h-4 w-32" />
            <span className="skeleton h-4 w-2/3" />
          </div>
        ))}
      </div>
    </SettingsShell>
  );
}
