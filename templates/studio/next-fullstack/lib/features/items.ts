export interface Item {
  id: string;
  title: string;
  body: string;
}

export function itemSummary(items: readonly Item[]): string {
  if (items.length === 0) return "No items yet";
  return items.length === 1 ? "1 item" : `${String(items.length)} items`;
}

export function newestFirst<T extends { createdAt: Date }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
