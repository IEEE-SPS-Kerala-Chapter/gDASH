"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Top tab bar of the Operations screen. Receives only plain {href, label}
 * pairs (the visibility rules stay on the server, in lib/ops-tabs.ts).
 * Scrolls sideways on phones instead of wrapping.
 */
export function OpsTabBar({
  tabs,
  label = "Operations",
}: {
  /** `exact`: only active on that path itself (for an index tab like "Overview"). */
  tabs: { href: string; label: string; exact?: boolean }[];
  label?: string;
}) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={label}
      className="-mx-1 flex gap-1.5 overflow-x-auto border-b border-ignite-edge/[0.08] px-1 pb-2"
    >
      {tabs.map((tab) => {
        const active = pathname === tab.href || (!tab.exact && pathname.startsWith(`${tab.href}/`));
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex-none whitespace-nowrap rounded-full px-4 py-2 font-ui text-[13px] font-semibold transition-colors",
              active ? "bg-ignite-primary text-ignite-on-primary" : "text-ignite-ink-soft hover:bg-ignite-lavender",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
