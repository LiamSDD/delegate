export function siteOrigin(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const url = new URL(request.url);
  if (forwardedHost !== undefined && forwardedHost !== "")
    return `${forwardedProto === "http" ? "http" : "https"}://${forwardedHost}`;
  return url.origin;
}
