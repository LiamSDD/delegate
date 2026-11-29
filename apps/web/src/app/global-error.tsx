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
          className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 px-4 py-12 text-center"
          role="alert"
        >
          <span className="badge badge-danger">Error</span>
          <div className="flex flex-col items-center gap-3">
            <h1 className="title-page">Delegate failed to load</h1>
            <p className="lead max-w-md">
              Something broke before the page could render. Reloading usually fixes it.
            </p>
          </div>
          <button type="button" onClick={retry} className="btn btn-primary">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
