"use client";
import { use } from "react";
import Link from "next/link";
import { Bell, PlayCircle, Thermometer } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { useNow } from "@/components/common/use-now";
import { AlarmTypeBadge, OnlineBadge } from "@/components/devices/status-badge";
import { TileGrid } from "@/components/devices/tile-grid";
import { Skeleton } from "@/components/ui/skeleton";
import { useLatest } from "@/hooks/use-latest";
import { formatValue } from "@/lib/status";
import { ago, formatDateTime } from "@/lib/time";

export default function LivePage({ params }: PageProps<"/devices/[id]">) {
  const { id } = use(params);
  const { data, error, isLoading } = useLatest(id);
  const now = useNow(1000);
  if (error) return <p className="text-sm text-alarm">{(error as Error).message}</p>;
  if (isLoading || !data) return <Skeleton className="h-96" />;
  const { device, reading, alarms } = data;
  const skew = new Date(data.serverTime).getTime() - Date.now();
  const tz = device.timezone;
  const chName = (n: number | null) => (n == null ? "" : (data.channels.find((c) => c.chNo === n)?.name ?? `CH${n}`));

  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {device.name} <OnlineBadge online={device.online} />
          </span>
        }
        sub={`${device.siteName} · ${device.model} · ${device.channelCount} channels · every ${device.intervalS} s`}
      >
        <div className="text-right text-sm">
          <div className="font-medium tabular" data-testid="last-updated">
            {reading ? `Last updated ${ago(reading.ts, now + skew)}` : "No readings yet"}
          </div>
          <div className="text-xs text-muted-foreground tabular">{reading ? formatDateTime(reading.ts, tz) : ""}</div>
        </div>
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
          <Thermometer className="size-4 text-muted-foreground" />
          <span className="text-xs text-muted-foreground uppercase">Ambient</span>
          <span className="text-lg font-semibold tabular">{formatValue(reading?.ambient, 1)}</span>
        </div>
        {data.activeRun && (
          <Link href="/runs" className="flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm text-primary">
            <PlayCircle className="size-4" /> Run “{data.activeRun.name}” since {formatDateTime(data.activeRun.startedAt, tz)}
          </Link>
        )}
        {alarms.length > 0 && (
          <Link
            href={`/alarms?device=${device.id}&active=1`}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-alarm/50 bg-alarm/10 px-3 py-2 text-sm"
          >
            <Bell className="size-4 text-alarm" />
            <span className="font-medium text-alarm">{alarms.length} active</span>
            {alarms.slice(0, 4).map((a) => (
              <span key={a.id} className="flex items-center gap-1">
                <AlarmTypeBadge type={a.type} code={a.faultCode} />
                <span className="text-xs">{a.chNo ? `CH${a.chNo} ${chName(a.chNo)}` : ""}</span>
              </span>
            ))}
            {alarms.length > 4 && <span className="text-xs">+{alarms.length - 4} more</span>}
          </Link>
        )}
      </div>

      <TileGrid data={data} />

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm border-2 border-ok" /> OK</span>
        <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm border-2 border-warn bg-warn/30" /> Near limit</span>
        <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm border-2 border-alarm bg-alarm/30" /> Alarm / sensor fault</span>
        <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm border-2 border-idle" /> Disabled / offline</span>
        <span>Device last seen {ago(device.lastSeenAt, now + skew)} · sparkline = last 30 min</span>
      </div>
    </div>
  );
}
