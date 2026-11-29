import type { DataRow } from "@delegate/studio";

export type DataChangeOp = "insert" | "update" | "delete";

export interface DataChange {
  projectId: string;
  table: string;
  op: DataChangeOp;
  row: DataRow;
}

export type DataChangeListener = (change: DataChange) => void | Promise<void>;

const listeners = new Set<DataChangeListener>();

export function onDataChange(listener: DataChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function reportFailure(error: unknown): void {
  console.error("data change listener failed", error instanceof Error ? error.name : "unknown");
}

export function emitDataChange(
  projectId: string,
  table: string,
  op: DataChangeOp,
  row: DataRow,
): void {
  const change: DataChange = { projectId, table, op, row };
  for (const listener of listeners) {
    try {
      const result = listener(change);
      if (result instanceof Promise) result.catch(reportFailure);
    } catch (error) {
      reportFailure(error);
    }
  }
}

export function dataChangeListenerCount(): number {
  return listeners.size;
}
