"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Market", active: (p: string) => p === "/" || p.startsWith("/stock"), phone: true },
  { href: "/positions", label: "Positions", active: (p: string) => p.startsWith("/positions"), phone: true },
  { href: "/#how-it-works", label: "How it works", active: () => false, phone: false },
];

function Links({ path }: { path: string | null }) {
  return LINKS.map((l) => {
    const on = path != null && l.active(path);
    return (
      <Link
        key={l.href}
        href={l.href}
        aria-current={on ? "page" : undefined}
        className={`${l.phone ? "flex" : "hidden sm:flex"} min-h-11 items-center text-sm ${on ? "font-semibold text-ink" : "text-muted hover:text-ink"}`}
      >
        {l.label}
      </Link>
    );
  });
}

/** Main nav with the current section highlighted. Render inside <Suspense>: the path is only known at request time. */
export function NavLinks() {
  return <Links path={usePathname()} />;
}

/** Same links without the highlight, for the prerendered shell. */
export function NavLinksFallback() {
  return <Links path={null} />;
}
