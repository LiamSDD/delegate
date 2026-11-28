import { v1Route } from "@/server/v1/route";

export const GET = v1Route("getEmbed");
export const PATCH = v1Route("updateEmbedOrigins");
export const DELETE = v1Route("revokeEmbed");
