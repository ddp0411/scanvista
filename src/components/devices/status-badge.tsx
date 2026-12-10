import { cn } from "@/lib/utils";

export function OnlineBadge({ online, className }: { online: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
        online ? "border-ok/40 bg-ok/10 text-ok" : "border-idle/40 bg-idle/10 text-muted-foreground",
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", online ? "animate-pulse bg-ok" : "bg-idle")} />
      {online ? "Online" : "Offline"}
    </span>
  );
}

const TYPE_STYLE: Record<string, string> = {
  HIGH: "bg-alarm/15 text-alarm border-alarm/30",
  LOW: "bg-alarm/15 text-alarm border-alarm/30",
  FAULT: "bg-alarm/15 text-alarm border-alarm/30",
  OFFLINE: "bg-idle/15 text-muted-foreground border-idle/40",
};

export function AlarmTypeBadge({ type, code }: { type: string; code?: string | null }) {
  return (
    <span className={cn("inline-flex rounded border px-1.5 py-0.5 text-xs font-semibold", TYPE_STYLE[type])}>
      {type === "FAULT" && code ? `FAULT ${code}` : type}
    </span>
  );
}
