import { apiDeps } from "@/server/deps";
import {
  handleGetEmbed,
  handleRevokeEmbed,
  handleUpdateEmbedOrigins,
} from "@/server/studio/embeds";

type Context = RouteContext<"/api/studio/embeds/[embedId]">;

export async function GET(request: Request, context: Context) {
  const { embedId } = await context.params;
  return handleGetEmbed(request, embedId, apiDeps());
}

export async function PATCH(request: Request, context: Context) {
  const { embedId } = await context.params;
  return handleUpdateEmbedOrigins(request, embedId, apiDeps());
}

export async function DELETE(request: Request, context: Context) {
  const { embedId } = await context.params;
  return handleRevokeEmbed(request, embedId, apiDeps());
}
