"use client";

import type { ProjectCard } from "@delegate/studio";
import { useEffect, useRef, useState } from "react";

import {
  FRAME_PERMISSIONS,
  FRAME_REFERRER_POLICY,
  FRAME_SANDBOX,
} from "@/lib/studio-preview/frame";
import { cn } from "@/lib/utils";

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 800;

type Brand = NonNullable<ProjectCard["brand"]>;

export function ProjectIcon({
  brand,
  fallback,
  className,
}: {
  brand: Brand | null;
  fallback: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      style={brand === null ? undefined : { backgroundColor: brand.accent, color: brand.accentFg }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md font-semibold tracking-tight",
        brand === null ? "bg-surface-3 text-text-muted" : "",
        className,
      )}
    >
      {brand?.initials ?? fallback}
    </span>
  );
}

export function ProjectPreview({
  card,
  versionKey,
  name,
  fallback,
  building,
}: {
  card: ProjectCard | undefined;
  versionKey: string | null;
  name: string;
  fallback: string;
  building: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [shown, setShown] = useState<{ key: string | null; src: string | null }>({
    key: versionKey,
    src: card?.previewPath ?? null,
  });
  const latest = card?.previewPath ?? null;
  if (shown.key !== versionKey || (shown.src === null && latest !== null)) {
    setShown({ key: versionKey, src: latest });
    setLoaded(false);
  }
  const src = shown.src;

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setScale(entry.contentRect.width / VIEWPORT_WIDTH);
    });
    resize.observe(box);
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting === true) {
          setVisible(true);
          seen.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    seen.observe(box);
    return () => {
      resize.disconnect();
      seen.disconnect();
    };
  }, []);

  return (
    <div
      ref={boxRef}
      className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-surface-2"
    >
      <div
        className={cn(
          "absolute inset-0 flex items-center justify-center transition-opacity duration-300",
          loaded ? "opacity-0" : "opacity-100",
        )}
      >
        <ProjectIcon brand={card?.brand ?? null} fallback={fallback} className="size-12 text-lg" />
      </div>
      {src === null || !visible || scale === 0 ? null : (
        <iframe
          src={src}
          title={`Preview of ${name}`}
          aria-hidden="true"
          tabIndex={-1}
          loading="lazy"
          sandbox={FRAME_SANDBOX}
          referrerPolicy={FRAME_REFERRER_POLICY}
          allow={FRAME_PERMISSIONS}
          onLoad={() => {
            setLoaded(true);
          }}
          style={{
            width: VIEWPORT_WIDTH,
            height: VIEWPORT_HEIGHT,
            transform: `scale(${String(scale)})`,
          }}
          className={cn(
            "pointer-events-none absolute top-0 left-0 max-w-none origin-top-left border-0 bg-white transition-opacity duration-300",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
      {building ? (
        <span className="badge badge-accent absolute top-2.5 left-2.5 shadow-xs">
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-accent motion-safe:animate-pulse"
          />
          Building
        </span>
      ) : null}
    </div>
  );
}
