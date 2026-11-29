import { hostingDeps } from "@/server/deps";
import {
  handleConnectHosting,
  handleDisconnectHosting,
  handleHostingSettings,
} from "@/server/studio/hosting";

export const maxDuration = 30;

export function GET(request: Request): Promise<Response> {
  return handleHostingSettings(request, hostingDeps());
}

export function PUT(request: Request): Promise<Response> {
  return handleConnectHosting(request, hostingDeps());
}

export function DELETE(request: Request): Promise<Response> {
  return handleDisconnectHosting(request, hostingDeps());
}
