"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function DeviceTabs({ id }: { id: string }) {
  const path = usePathname();
  const tabs = [
    { href: `/devices/${id}`, label: "Live" },
    { href: `/devices/${id}/trends`, label: "Trends" },
    { href: `/devices/${id}/export`, label: "Download" },
  ];
  return (
    <div className="mb-4 flex gap-1 border-b">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm text-muted-foreground hover:text-foreground",
            path === t.href ? "border-primary font-medium text-foreground" : "border-transparent",
          )}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
