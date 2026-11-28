import { type Audience } from "../agent/context";
import { type ModelsConfig } from "../models";
import type { RunMissionOptions } from "../server";
import { type EmbeddingProvider, resolveEmbeddings } from "./embeddings";

export function missionEmbeddings(
  options: Pick<RunMissionOptions, "embeddings" | "env" | "context" | "fetchImpl">,
  config: ModelsConfig,
  audience: Audience,
): EmbeddingProvider | undefined {
  if (options.embeddings === null) return undefined;
  return (
    options.embeddings ??
    resolveEmbeddings({
      config,
      env: options.env,
      audience,
      classification: options.context.classification,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    })
  );
}
