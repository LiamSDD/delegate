import packageJson from "../../package.json";

export const SITE_ORIGIN = "https://trydelegate.app";
export const APP_VERSION: string = packageJson.version;

export const DOCS_URL = "/docs";

export const NAV_ITEMS = [
  { href: "/runs", label: "Runs" },
  { href: "/agents", label: "Agents" },
  { href: "/control", label: "Control" },
  { href: "/evals", label: "Evals" },
  { href: "/docs", label: "Docs" },
] as const;
