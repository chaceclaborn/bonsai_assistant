"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Leaf, MessageCircle, Settings } from "lucide-react";
import { cn } from "@/lib/utils";

// Per-plant history lives on the plant detail page, so there is no separate
// History tab — a cross-plant chart would be noise at this scale.
const TABS = [
  { href: "/", label: "Trees", icon: Leaf },
  { href: "/chat", label: "Ask", icon: MessageCircle },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/**
 * Bottom tab bar. Mobile-first because the native shell is the primary
 * target; it stays bottom-anchored on desktop rather than becoming a sidebar,
 * so the web and native builds look like the same product.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-dvh">
      <main className="mx-auto w-full max-w-2xl px-4 pb-28 pt-6 safe-area-top">{children}</main>

      <nav className="glass safe-area-bottom fixed inset-x-0 bottom-0 z-40 border-t">
        <ul className="mx-auto flex w-full max-w-2xl items-stretch">
          {TABS.map(({ href, label, icon: Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <li key={href} className="flex-1">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors",
                    active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className={cn("size-5 transition-transform", active && "scale-110")} strokeWidth={active ? 2.2 : 1.7} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
