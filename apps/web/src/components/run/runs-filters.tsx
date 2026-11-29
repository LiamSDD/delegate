"use client";

import { Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "active", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "stopped", label: "Stopped" },
] as const;

const KIND_OPTIONS = [
  { value: "", label: "All kinds" },
  { value: "studio", label: "Studio builds" },
  { value: "agent", label: "Agents" },
  { value: "mission", label: "Missions" },
] as const;

const SINCE_OPTIONS = [
  { value: "", label: "Any time" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
] as const;

const SEARCH_DELAY_MS = 300;

export function RunsFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const apply = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value === "") next.delete(key);
    else next.set(key, value);
    next.delete("before");
    const search = next.toString();
    startTransition(() => {
      router.replace(search === "" ? pathname : `${pathname}?${search}`, { scroll: false });
    });
  };

  const select = (
    key: string,
    label: string,
    options: readonly { value: string; label: string }[],
  ) => (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="sr-only">{label}</span>
      <select
        className="field"
        value={params.get(key) ?? ""}
        onChange={(event) => {
          apply(key, event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div
      role="search"
      aria-busy={pending}
      className="@container grid grid-cols-1 gap-2 @lg:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,11rem))]"
    >
      <label className="relative flex min-w-0 items-center">
        <span className="sr-only">Search runs</span>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 size-4 text-text-subtle"
        />
        <input
          type="search"
          className="field pr-9 pl-9"
          placeholder="Search by site, project, agent, request or run id"
          maxLength={120}
          value={query}
          onChange={(event) => {
            const value = event.target.value;
            setQuery(value);
            if (timer.current !== null) clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              apply("q", value.trim());
            }, SEARCH_DELAY_MS);
          }}
        />
        {query === "" ? null : (
          <button
            type="button"
            aria-label="Clear the search"
            className="btn btn-ghost btn-icon btn-xs absolute right-1.5"
            onClick={() => {
              setQuery("");
              apply("q", "");
            }}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </label>
      {select("status", "Status", STATUS_OPTIONS)}
      {select("kind", "Kind", KIND_OPTIONS)}
      {select("since", "Created", SINCE_OPTIONS)}
    </div>
  );
}

const LIVE_REFRESH_MS = 4_000;

export function RunsLiveRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, LIVE_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active, router]);
  return null;
}
