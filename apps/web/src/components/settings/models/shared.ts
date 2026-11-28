export const inputClass =
  "h-9 w-full min-w-0 rounded-md border border-border bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus-visible:border-border-strong focus-visible:outline-none";
export const primaryButton =
  "inline-flex h-9 items-center justify-center rounded-md bg-text px-4 text-sm font-medium text-surface hover:opacity-90 disabled:opacity-50";
export const quietButton =
  "inline-flex h-8 items-center justify-center rounded-md border border-border px-3 text-sm text-text-muted hover:border-border-strong hover:text-text disabled:opacity-50";

export async function send<T>(path: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      typeof json === "object" && json !== null && "error" in json ? json.error : undefined;
    const message =
      typeof error === "object" &&
      error !== null &&
      "message" in error &&
      typeof error.message === "string"
        ? error.message
        : `Request failed (${String(response.status)})`;
    throw new Error(message);
  }
  return json as T;
}

export const toneClass = {
  ok: "border-success/40 bg-success-soft text-success",
  warn: "border-warning/40 bg-warning-soft text-warning",
  error: "border-danger/40 bg-danger-soft text-danger",
} as const;
