import { STUDIO_API, type StartShipRequest } from "@delegate/studio";
import { useSyncExternalStore } from "react";

import type { ShipRunView } from "@/lib/studio-ship/run-view";
import type { StackBlitzForm } from "@/lib/studio-ship/stackblitz";

export type ShipCall<T> = { ok: true; data: T } | { ok: false; message: string; status: number };

async function failure(
  response: Response,
): Promise<{ ok: false; message: string; status: number }> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return {
      ok: false,
      status: response.status,
      message: body.error?.message ?? `The request failed (HTTP ${String(response.status)}).`,
    };
  } catch {
    return {
      ok: false,
      status: response.status,
      message: `The request failed (HTTP ${String(response.status)}).`,
    };
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<ShipCall<T>> {
  try {
    const response = await fetch(path, { cache: "no-store", ...init });
    if (!response.ok) return await failure(response);
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "Delegate could not be reached. Check your connection.",
    };
  }
}

const jsonBody = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const noSubscription = () => () => undefined;

export function useOrigin(): string {
  return useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => "",
  );
}

export function exportPath(projectId: string, versionId: string, format: "zip" | "stackblitz") {
  const query = new URLSearchParams({ versionId, ...(format === "zip" ? {} : { format }) });
  return `${STUDIO_API.export(projectId)}?${query.toString()}`;
}

export async function downloadZip(projectId: string, versionId: string): Promise<ShipCall<string>> {
  try {
    const response = await fetch(exportPath(projectId, versionId, "zip"), { cache: "no-store" });
    if (!response.ok) return await failure(response);
    const disposition = response.headers.get("content-disposition") ?? "";
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "studio-site.zip";
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 5_000);
    return { ok: true, data: name };
  } catch {
    return { ok: false, status: 0, message: "The download failed. Check your connection." };
  }
}

export function stackblitzFields(projectId: string, versionId: string) {
  return request<StackBlitzForm>(exportPath(projectId, versionId, "stackblitz"));
}

export function submitStackBlitz(form: StackBlitzForm): void {
  const element = document.createElement("form");
  element.method = form.method;
  element.action = form.action;
  element.target = form.target;
  element.rel = "noopener noreferrer";
  element.hidden = true;
  for (const [name, value] of Object.entries(form.fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    element.append(input);
  }
  document.body.append(element);
  element.submit();
  element.remove();
}

export function startShip(projectId: string, body: StartShipRequest) {
  return request<{ projectId: string; runId: string }>(STUDIO_API.ship(projectId), jsonBody(body));
}

export function shipRun(runId: string) {
  return request<ShipRunView>(`/api/studio/ship/${runId}`);
}

export function decideShip(
  runId: string,
  decision: { decision: "approved" | "rejected"; specHash: string; reason?: string },
) {
  return request<ShipRunView>(STUDIO_API.shipDecision(runId), jsonBody(decision));
}

export function revokeLink(projectId: string, slug: string) {
  return request<{ revoked: true }>(
    `${STUDIO_API.publication(slug)}?${new URLSearchParams({ projectId }).toString()}`,
    { method: "DELETE" },
  );
}
