import "./globals.css";

import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";

import { AppSidebar, MobileBar } from "@/components/app-shell/app-sidebar";
import { primaryLinks, secondaryLinks } from "@/components/app-shell/nav-model";
import { visibleSettingsPages } from "@/components/settings/settings-frame";
import type { PaletteContext } from "@/lib/commands";
import { ShellMain } from "@/components/app-shell/shell-main";
import { CommandPaletteProvider } from "@/components/command-palette";
import { NotificationsProvider } from "@/components/notifications/notifications";
import { HeadInitScript } from "@/components/head-init-script";
import { fontVariables } from "@/fonts";
import { MotionProvider } from "@/components/motion-provider";
import { EMBED_REQUEST_HEADER } from "@/lib/security-headers";
import { navItems } from "@/lib/nav";
import { APP_VERSION, displayVersion } from "@/lib/site";
import { shellWorkspaceName } from "@/server/shell";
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
          <HeadInitScript variant="theme" />
        </head>
        <body className="h-dvh overflow-hidden bg-surface text-text">{children}</body>
      </html>
    );
  }
  const studio = isStudioEnabled(process.env);
  const shell = {
    items: navItems({ studio }),
    statusPage: isHealthEnabled(process.env, "statusPage"),
    version: displayVersion(APP_VERSION),
    workspaceName: await shellWorkspaceName(),
  };
  const palette: PaletteContext = {
    features: { studio },
    navigation: [...primaryLinks(shell.items), ...secondaryLinks(shell.statusPage)].map(
      ({ href, label }) => ({ href, label }),
    ),
    settings: visibleSettingsPages().map(({ href, label, summary }) => ({ href, label, summary })),
  };
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        <HeadInitScript variant="shell" />
      </head>
      <body className="min-h-dvh bg-canvas text-text">
        <a
          href="#main"
          className="fixed top-2 left-2 z-50 -translate-y-16 rounded-md bg-ink px-3 py-2 text-sm text-ink-fg focus-visible:translate-y-0"
        >
          Skip to content
        </a>
        <MotionProvider>
          <CommandPaletteProvider context={palette}>
            <NotificationsProvider>
              <div className="flex min-h-dvh">
                <AppSidebar {...shell} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <MobileBar {...shell} />
                  <ShellMain>{children}</ShellMain>
                </div>
              </div>
            </NotificationsProvider>
          </CommandPaletteProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
