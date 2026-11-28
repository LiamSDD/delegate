import { byokSecretValues, type RunByok } from "./byok";
import { type RunEventDraft } from "./events";
import { redactSecrets } from "./redact";

function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactDeep(item, secrets)]),
    );
  return value;
}

export function guardByokEmit(
  emit: (event: RunEventDraft) => Promise<void>,
  byok: RunByok | undefined,
): (event: RunEventDraft) => Promise<void> {
  const secrets = byokSecretValues(byok);
  if (secrets.length === 0) return emit;
  return (event) =>
    emit({ ...event, payload: redactDeep(event.payload, secrets) } as RunEventDraft);
}
