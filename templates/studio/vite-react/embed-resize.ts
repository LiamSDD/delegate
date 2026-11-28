/// <reference lib="dom" />
const EMBED_RESIZE_TYPE = "delegate-embed:resize";
const EMBED_MIN_HEIGHT = 120;
const EMBED_MAX_HEIGHT = 4000;
const EMBED_FRAME_MS = 16;
const EMBED_PATH = /^\/e\/([A-Za-z0-9-]{1,64})\//;

export function embedIdFromPath(pathname: unknown): string | null {
  if (typeof pathname !== "string") return null;
  return EMBED_PATH.exec(pathname)?.[1] ?? null;
}

export function embedContentHeight(doc: Document): number {
  const body = doc.body as HTMLElement | null;
  if (body === null) return EMBED_MIN_HEIGHT;
  const top = body.getBoundingClientRect().top;
  let bottom = 0;
  for (const child of Array.from(body.children))
    bottom = Math.max(bottom, child.getBoundingClientRect().bottom - top);
  return bottom;
}

export function postEmbedHeight(win: Window, embedId: string): void {
  const measured = Math.ceil(embedContentHeight(win.document));
  const height = Math.min(EMBED_MAX_HEIGHT, Math.max(EMBED_MIN_HEIGHT, measured || 0));
  win.parent.postMessage({ type: EMBED_RESIZE_TYPE, embedId, height }, "*");
}

export function watchEmbedHeight(win: Window & typeof globalThis): void {
  const embedId = embedIdFromPath(win.location.pathname);
  if (embedId === null || win.parent === win || win.origin !== "null") return;
  let queued = false;
  const flush = () => {
    queued = false;
    postEmbedHeight(win, embedId);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    if (typeof win.requestAnimationFrame === "function") win.requestAnimationFrame(flush);
    else win.setTimeout(flush, EMBED_FRAME_MS);
  };
  win.addEventListener("load", schedule);
  const body = win.document.body as HTMLElement | null;
  if (body !== null && typeof win.ResizeObserver === "function") {
    const observer = new win.ResizeObserver(schedule);
    observer.observe(body);
    for (const child of Array.from(body.children)) observer.observe(child);
  }
  schedule();
}

watchEmbedHeight(window);
