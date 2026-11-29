import { getAppDatabase } from "../../db";
import { connectFlowsToProjectData } from "../../flows/data-bridge";
import { keepAfterResponse } from "./events";
import type { DataApiDeps } from "./rest-api";

export function dataApiRouteDeps(): DataApiDeps {
  connectFlowsToProjectData(getAppDatabase);
  return { app: getAppDatabase, keepAlive: keepAfterResponse };
}
