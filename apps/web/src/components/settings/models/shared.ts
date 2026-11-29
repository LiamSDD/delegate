export const inputClass = "field";
export const primaryButton = "btn btn-primary";
export const quietButton = "btn btn-secondary btn-sm";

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
  ok: "border-success/30 bg-success-soft text-success",
  warn: "border-warning/30 bg-warning-soft text-warning",
  error: "border-danger/30 bg-danger-soft text-danger",
} as const;
