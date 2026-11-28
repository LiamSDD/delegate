const SCOPE_COPY: Record<string, string> = {
  "missions:run":
    "Start Delegate missions and Autopilot runs and decide their plans, and read and cancel every run in this workspace, with its results.",
  "agents:run":
    "Send messages to the agents saved in this workspace, and read and cancel those agents' runs.",
};

export function scopeLines(scopes: readonly string[]): string[] {
  return scopes.map((scope) => SCOPE_COPY[scope] ?? scope);
}
