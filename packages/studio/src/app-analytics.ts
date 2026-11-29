import { z } from "zod";

export const APP_ANALYTICS_SOURCES = ["hosted", "embed", "deploy"] as const;
export const AppAnalyticsSourceSchema = z.enum(APP_ANALYTICS_SOURCES);
export type AppAnalyticsSource = z.infer<typeof AppAnalyticsSourceSchema>;

export const ANALYTICS_LIMITS = {
  days: 30,
  pathChars: 200,
  errorChars: 200,
  bodyBytes: 2_048,
} as const;

export const BeaconSchema = z.strictObject({
  source: z.enum(["hosted", "deploy"]),
  path: z.string().max(2_000),
  error: z.string().max(1_000).optional(),
});
export type Beacon = z.infer<typeof BeaconSchema>;

export function analyticsPath(raw: string): string {
  let path = raw.trim();
  try {
    path = new URL(path, "https://app.invalid").pathname;
  } catch {
    return "/";
  }
  const clean = path.replace(/[\s\p{Cc}]+/gu, "").replace(/\/{2,}/g, "/");
  const normal = clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
  return normal.startsWith("/") && normal.length <= ANALYTICS_LIMITS.pathChars ? normal : "/";
}

export const AppAnalyticsSchema = z.strictObject({
  enabled: z.boolean(),
  days: z.array(
    z.strictObject({
      day: z.string(),
      views: z.number().int().nonnegative(),
      visitors: z.number().int().nonnegative(),
      errors: z.number().int().nonnegative(),
      linkViews: z.number().int().nonnegative(),
    }),
  ),
  pages: z.array(z.strictObject({ path: z.string(), views: z.number().int().nonnegative() })),
  sources: z.array(
    z.strictObject({
      source: z.enum(["hosted", "embed", "deploy", "link"]),
      views: z.number().int().nonnegative(),
    }),
  ),
  errors: z.array(
    z.strictObject({
      message: z.string(),
      count: z.number().int().nonnegative(),
      lastDay: z.string(),
    }),
  ),
});
export type AppAnalytics = z.infer<typeof AppAnalyticsSchema>;

export function beaconScript(endpoint: string, source: "hosted" | "deploy"): string {
  const target = JSON.stringify(endpoint);
  const kind = JSON.stringify(source);
  return `(function(){var u=${target},s=${kind},n=0,last="";function send(b){var d=JSON.stringify(b);try{if(navigator.sendBeacon&&navigator.sendBeacon(u,new Blob([d],{type:"text/plain"})))return;}catch(e){}try{fetch(u,{method:"POST",body:d,keepalive:true,mode:"no-cors",credentials:"omit",headers:{"Content-Type":"text/plain"}});}catch(e){}}function view(){var p=location.pathname;if(p===last)return;last=p;send({source:s,path:p});}window.addEventListener("error",function(e){if(n>=5)return;n+=1;send({source:s,path:location.pathname,error:String(e&&e.message||"Script error").slice(0,200)});});window.addEventListener("unhandledrejection",function(e){if(n>=5)return;n+=1;var r=e&&e.reason;send({source:s,path:location.pathname,error:String(r&&r.message||r||"Unhandled rejection").slice(0,200)});});var push=history.pushState;history.pushState=function(){var r=push.apply(this,arguments);view();return r;};window.addEventListener("popstate",view);if(document.readyState==="complete")view();else window.addEventListener("load",view);})();\n`;
}
