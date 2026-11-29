import "./globals.css";

import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";

import { AppSidebar, MobileBar } from "@/components/app-shell/app-sidebar";
import { CommandPaletteProvider } from "@/components/command-palette";
import { fontVariables } from "@/fonts";
import { MotionProvider } from "@/components/motion-provider";
import { SiteFooter } from "@/components/site-footer";
import { EMBED_REQUEST_HEADER } from "@/lib/security-headers";
import { navItems } from "@/lib/nav";
import { sidebarInitScript } from "@/lib/sidebar";
import { APP_VERSION } from "@/lib/site";
import { themeInitScript } from "@/lib/theme";
import { isHealthEnabled, isStudioEnabled } from "@/flags";

export const metadata: Metadata = {
  title: { default: "Delegate", template: "%s · Delegate" },
  description: "Turns a company's goals into finished, verified work, safely enough to let it run.",
  metadataBase: new URL("https://trydelegate.app"),
  openGraph: {
    type: "website",
    siteName: "Delegate",
    title: "Delegate · give it a goal, get back verified work",
    description:
      "Open-source multi-agent platform: parallel agents, every claim checked against its source, risky actions wait for approval.",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f3f4" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  const embed = (await headers()).get(EMBED_REQUEST_HEADER) === "1";
  if (embed) {
    return (
      <html lang="en" className={fontVariables} suppressHydrationWarning>
        <head>
          <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        </head>
        <body className="h-dvh overflow-hidden bg-surface text-text">{children}</body>
      </html>
    );
  }
  const shell = {
    items: navItems({ studio: isStudioEnabled(process.env) }),
    statusPage: isHealthEnabled(process.env, "statusPage"),
    version: APP_VERSION,
  };
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript + sidebarInitScript }} />
      </head>
      <body className="min-h-dvh bg-canvas text-text">
        <a
          href="#main"
          className="fixed top-2 left-2 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-fg focus-visible:translate-y-0"
        >
          Skip to content
        </a>
        <MotionProvider>
          <CommandPaletteProvider>
            <div className="flex min-h-dvh">
              <AppSidebar {...shell} />
              <div className="flex min-w-0 flex-1 flex-col">
                <MobileBar {...shell} />
                <main
                  id="main"
                  tabIndex={-1}
                  className="flex min-w-0 flex-1 flex-col bg-bg outline-none lg:my-(--shell-gap) lg:mr-(--shell-gap) lg:min-h-[calc(100dvh-2*var(--shell-gap))] lg:rounded-xl lg:border lg:border-border lg:shadow-sm"
                >
                  <div className="flex min-w-0 flex-1 flex-col">{children}</div>
                  <SiteFooter />
                </main>
              </div>
            </div>
          </CommandPaletteProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
