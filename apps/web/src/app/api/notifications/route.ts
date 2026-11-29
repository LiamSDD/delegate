import { apiDeps } from "@/server/deps";
import { handleNotifications } from "@/server/notifications";

export function GET(request: Request): Promise<Response> {
  return handleNotifications(request, apiDeps());
}
