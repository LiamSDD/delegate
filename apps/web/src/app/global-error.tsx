"use client";

import "./globals.css";

import { fontVariables } from "@/fonts";
import { themeInitScript } from "@/lib/theme";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        <title>Delegate is unavailable</title>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="flex min-h-dvh items-center bg-bg text-text">
        <main
          className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 px-4 text-center"
          role="alert"
        >
          <p className="eyebrow text-danger">Error</p>
          <h1 className="font-serif text-display-sm tracking-display text-balance">
            Delegate failed to load
          </h1>
          <p className="text-base text-text-muted text-pretty">
            Something broke before the page could render. Reloading usually fixes it.
          </p>
          <button type="button" onClick={retry} className="btn btn-primary mt-2">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
