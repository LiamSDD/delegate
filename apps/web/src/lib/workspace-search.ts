import { z } from "zod";

import { normaliseSearchText } from "./docs/search";

export const WORKSPACE_SEARCH_PATH = "/api/search";
export const WORKSPACE_SEARCH_KINDS = ["project", "run", "agent", "workflow"] as const;
export const WORKSPACE_SEARCH_PER_KIND = 5;
export const WORKSPACE_SEARCH_MAX_QUERY = 120;

export const WorkspaceSearchResultSchema = z.object({
  kind: z.enum(WORKSPACE_SEARCH_KINDS),
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  href: z.string().startsWith("/"),
});
export type WorkspaceSearchResult = z.infer<typeof WorkspaceSearchResultSchema>;

export const WorkspaceSearchReplySchema = z.object({
  query: z.string(),
  results: z.array(WorkspaceSearchResultSchema),
});
export type WorkspaceSearchReply = z.infer<typeof WorkspaceSearchReplySchema>;

export function searchTerms(query: string): string[] {
  return normaliseSearchText(query.slice(0, WORKSPACE_SEARCH_MAX_QUERY))
    .split(" ")
    .filter((term) => term !== "");
}

export function matchScore(terms: readonly string[], title: string, detail = ""): number {
  if (terms.length === 0) return 1;
  const titleText = normaliseSearchText(title);
  const titleWords = titleText.split(" ");
  const detailText = normaliseSearchText(detail);
  let total = 0;
  for (const term of terms) {
    if (titleWords.some((word) => word.startsWith(term))) total += 3;
    else if (titleText.includes(term)) total += 2;
    else if (detailText.includes(term)) total += 1;
    else return 0;
  }
  return total / terms.length;
}

export function rankMatches<T>(
  items: readonly T[],
  terms: readonly string[],
  text: (item: T) => { title: string; detail?: string },
  limit: number,
): T[] {
  return items
    .map((item, order) => {
      const { title, detail } = text(item);
      return { item, order, score: matchScore(terms, title, detail) };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}
