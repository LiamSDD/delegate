import { publicOriginConfig, type PublicOriginConfig } from "@delegate/studio";

export function studioPublicOrigin(
  appOrigin: string,
  env: Record<string, string | undefined> = process.env,
): PublicOriginConfig {
  return publicOriginConfig({
    value: env.STUDIO_PUBLIC_ORIGIN,
    appOrigin,
    production: env.NODE_ENV === "production",
  });
}
