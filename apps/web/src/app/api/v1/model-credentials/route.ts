import { v1Route } from "@/server/v1/route";

export const maxDuration = 30;

export const GET = v1Route("listModelCredentials");
export const POST = v1Route("createModelCredential");
