"use client";
import Link from "next/link";
import { Bell, LineChart, Download, PlayCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { formatValue } from "@/lib/status";
import { ago, formatDateTime } from "@/lib/time";
import type { DeviceListItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { OnlineBadge } from "./status-badge";

export function DeviceCard({ d, now }: { d: DeviceListItem; now: number }) {
  return (
    <Card className={cn("gap-0 p-0", d.activeAlarms > 0 && d.online && "border-alarm/60")}>
      <Link href={`/devices/${d.id}`} className="block p-4 hover:bg-muted/40">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-semibold">{d.name}</div>
            <div className="truncate text-xs text-muted-foreground">
              {d.model} · {d.channelCount} ch
            </div>
          </div>
          <OnlineBadge online={d.online} />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md bg-muted/60 p-2">
            <div className="text-[11px] text-muted-foreground uppercase">Min now</div>
            <div className="text-lg font-semibold tabular">{formatValue(d.min, 1)}</div>
          </div>
          <div className="rounded-md bg-muted/60 p-2">
            <div className="text-[11px] text-muted-foreground uppercase">Max now</div>
            <div className="text-lg font-semibold tabular">{formatValue(d.max, 1)}</div>
          </div>
          <div className={cn("rounded-md p-2", d.activeAlarms ? "bg-alarm/15 text-alarm" : "bg-muted/60")}>
            <div className="text-[11px] uppercase opacity-80">Alarms</div>
            <div className="text-lg font-semibold tabular">{d.activeAlarms}</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span title={formatDateTime(d.lastSeenAt, d.timezone)}>Last seen {ago(d.lastSeenAt, now)}</span>
          {d.ambient != null && <span className="tabular">Ambient {formatValue(d.ambient, 1)}</span>}
          {d.faults > 0 && <span className="font-medium text-alarm">{d.faults} sensor fault{d.faults > 1 ? "s" : ""}</span>}
        </div>
        {d.activeRun && (
          <div className="mt-2 flex items-center gap-1.5 text-xs text-primary">
            <PlayCircle className="size-3.5" /> Run: {d.activeRun.name}
          </div>
        )}
      </Link>
      <div className="flex border-t text-xs">
        <Link href={`/devices/${d.id}/trends`} className="flex flex-1 items-center justify-center gap-1.5 py-2 hover:bg-muted/50">
          <LineChart className="size-3.5" /> Trends
        </Link>
        <Link href={`/devices/${d.id}/export`} className="flex flex-1 items-center justify-center gap-1.5 border-l py-2 hover:bg-muted/50">
          <Download className="size-3.5" /> Download
        </Link>
        <Link href={`/alarms?device=${d.id}`} className="flex flex-1 items-center justify-center gap-1.5 border-l py-2 hover:bg-muted/50">
          <Bell className="size-3.5" /> Alarms
        </Link>
      </div>
    </Card>
  );
}
