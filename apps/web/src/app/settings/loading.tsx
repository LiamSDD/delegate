import { SettingsShell, SettingsSkeletonCard } from "@/components/settings/settings-frame";

export default function SettingsLoading() {
  return (
    <SettingsShell busy>
      <header aria-hidden="true" className="flex flex-col gap-3 pb-2">
        <span className="skeleton h-9 w-2/3" />
        <span className="skeleton h-4 w-full" />
      </header>
      <p role="status" className="text-sm text-text-subtle">
        Reading your workspace…
      </p>
      <div aria-hidden="true" className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        {[0, 1, 2, 3].map((tile) => (
          <div key={tile} className="card flex flex-col gap-2 p-4">
            <span className="skeleton h-3.5 w-16" />
            <span className="skeleton h-6 w-24 max-w-full" />
          </div>
        ))}
      </div>
      <SettingsSkeletonCard />
      <SettingsSkeletonCard />
    </SettingsShell>
  );
}
