import { cn } from "@/lib/utils";

export function Logo({ dark = true, className }: { dark?: boolean; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
        <rect x="1" y="1" width="22" height="22" rx="5" className="fill-primary" />
        <path d="M5 15 L9 9 L13 13 L19 6" stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="19" cy="6" r="1.6" fill="white" />
      </svg>
      <span className={dark ? "text-sidebar-foreground" : "text-foreground"}>ScanVista</span>
    </span>
  );
}
