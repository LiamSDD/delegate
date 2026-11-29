import { apiDeps } from "../deps";
import type { FlowApiDeps } from "./api";

export function flowApiDeps(): FlowApiDeps {
  return { api: apiDeps() };
}
