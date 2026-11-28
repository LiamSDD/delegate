import { apiDeps } from "../deps";
import type { A2aDeps } from "./backend";

export function a2aDeps(): A2aDeps {
  return { api: apiDeps(), interop: { env: process.env } };
}
