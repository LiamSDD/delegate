import Link from "next/link";

import { CommandPaletteButton } from "@/components/command-palette";
import { Monogram } from "@/components/monogram";
import { NavLinks } from "@/components/nav-links";
import { ThemeToggle } from "@/components/theme-toggle";
import { isStudioEnabled } from "@/flags";
import { navItems } from "@/lib/nav";

export function SiteHeader() {
  const items = navItems({ studio: isStudioEnabled(process.env) });
  return (
    <header data-print="hide" className="sticky top-0 z-40 border-b border-border bg-bg">
      <div className="page flex h-14 items-center gap-6">
        <Link
          href="/"
          className="-ml-1 flex items-center gap-2 rounded-md px-1 py-1"
          aria-label="Delegate, home"
        >
          <Monogram />
          <span className="font-serif text-lg leading-none font-medium tracking-heading">
            Delegate
          </span>
        </Link>
        <nav aria-label="Primary" className="hidden md:block">
          <NavLinks items={items} />
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <CommandPaletteButton />
          <ThemeToggle />
        </div>
      </div>
      <nav aria-label="Primary" className="border-t border-border md:hidden">
        <NavLinks className="page h-11 overflow-x-auto" placement="row" items={items} />
      </nav>
    </header>
  );
}
