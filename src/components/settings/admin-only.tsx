"use client";
import { useCan } from "@/hooks/use-me";

export function AdminOnly({ children }: { children: React.ReactNode }) {
  const ok = useCan("admin");
  if (!ok) return <p className="text-sm text-muted-foreground">Only administrators can open this page.</p>;
  return <>{children}</>;
}
