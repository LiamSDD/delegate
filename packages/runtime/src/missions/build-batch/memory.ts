import { type BuildItemOutcome } from "../../events";
import { type BuildQueueEntry, type BuildQueueStore } from "./run";

export const BUILD_CLAIM_LEASE_MS = 10 * 60_000;

export function createMemoryBuildQueue(now: () => number = Date.now): BuildQueueStore & {
  entries(): BuildQueueEntry[];
} {
  const entries = new Map<string, BuildQueueEntry>();
  const entry = (key: string): BuildQueueEntry => {
    const found = entries.get(key);
    if (found === undefined) throw new Error(`No queued build ${key}`);
    return found;
  };
  return {
    entries: () => [...entries.values()].sort((a, b) => a.position - b.position),
    enqueue: (keys) => {
      let added = 0;
      keys.forEach((key, index) => {
        if (entries.has(key)) return;
        entries.set(key, {
          key,
          position: index + 1,
          status: "queued",
          childRunId: null,
          attempts: 0,
          nextAttemptAt: new Date(now()),
          createdAt: new Date(now()),
        });
        added += 1;
      });
      return Promise.resolve(added);
    },
    claimNext: () => {
      const due = [...entries.values()]
        .filter(
          (item) =>
            (item.status === "queued" || item.status === "claimed") &&
            item.nextAttemptAt.getTime() <= now(),
        )
        .sort((a, b) => a.position - b.position)[0];
      if (due === undefined) return Promise.resolve(null);
      due.status = "claimed";
      due.attempts += 1;
      due.nextAttemptAt = new Date(now() + BUILD_CLAIM_LEASE_MS);
      return Promise.resolve({ ...due });
    },
    requeue: (key, nextAttemptAt) => {
      const item = entry(key);
      item.status = "queued";
      item.nextAttemptAt = nextAttemptAt;
      return Promise.resolve();
    },
    markStarted: (key, childRunId) => {
      const item = entry(key);
      item.status = "started";
      item.childRunId = childRunId;
      return Promise.resolve();
    },
    markSettled: (key, status: BuildItemOutcome) => {
      entry(key).status = status;
      return Promise.resolve();
    },
  };
}
