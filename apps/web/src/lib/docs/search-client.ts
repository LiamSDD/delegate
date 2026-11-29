import { z } from "zod";

import { SEARCH_INDEX_PATH, type SearchEntry } from "./search";

export const SearchIndexSchema = z.array(
  z.object({
    route: z.string().startsWith("/docs"),
    title: z.string(),
    section: z.string(),
    summary: z.string(),
    headings: z.array(z.object({ id: z.string(), text: z.string() })),
  }),
);

let indexRequest: Promise<SearchEntry[]> | null = null;

export function loadSearchIndex(): Promise<SearchEntry[]> {
  indexRequest ??= fetch(SEARCH_INDEX_PATH, { headers: { accept: "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Search index answered ${String(response.status)}`);
      return SearchIndexSchema.parse(await response.json());
    })
    .catch((error: unknown) => {
      indexRequest = null;
      throw error;
    });
  return indexRequest;
}
