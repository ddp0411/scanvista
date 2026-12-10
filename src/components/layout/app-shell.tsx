"use client";
import Link from "next/link";
import { MeProvider } from "@/hooks/use-me";
import type { Me } from "@/lib/types";
import { Logo } from "./logo";
import { SidebarNav } from "./sidebar";
import { Topbar } from "./topbar";

export function AppShell({ me, children }: { me: Me; children: React.ReactNode }) {
  return (
    <MeProvider me={me}>
      <div className="flex min-h-svh">
        <aside className="sticky top-0 hidden h-svh w-56 shrink-0 flex-col overflow-y-auto bg-sidebar text-sidebar-foreground lg:flex">
          <Link href="/" className="flex h-12 items-center border-b border-sidebar-border px-4">
            <Logo />
          </Link>
          <SidebarNav />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar />
          <main className="flex-1 p-3 sm:p-4 lg:p-5">{children}</main>
        </div>
      </div>
    </MeProvider>
  );
}
