import { v1Route } from "@/server/v1/route";

export const maxDuration = 300;

export const GET = v1Route("getAgent");
export const PATCH = v1Route("updateAgent");
export const DELETE = v1Route("archiveAgent");
