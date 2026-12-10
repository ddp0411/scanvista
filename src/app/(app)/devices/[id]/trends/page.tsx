"use client";
import { use, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { colourFor } from "@/components/charts/colours";
import { ChannelPicker } from "@/components/devices/channel-picker";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLatest } from "@/hooks/use-latest";
import { useSeries } from "@/hooks/use-series";
import { api, qs } from "@/lib/api";
import { formatValue } from "@/lib/status";
import { formatDateTime, toLocalInput, zonedLocalToUtc } from "@/lib/time";
import type { RunRow } from "@/lib/types";
import { cn } from "@/lib/utils";

const TrendChart = dynamic(() => import("@/components/charts/trend-chart"), {
  ssr: false,
  loading: () => <Skeleton className="h-[420px]" />,
});

const PRESETS = [
  { key: "1h", label: "1 h", ms: 3600_000 },
  { key: "8h", label: "8 h", ms: 8 * 3600_000 },
  { key: "24h", label: "24 h", ms: 24 * 3600_000 },
  { key: "7d", label: "7 d", ms: 7 * 86400_000 },
] as const;
type PresetKey = (typeof PRESETS)[number]["key"] | "custom" | "run";

const BUCKET_LABEL: Record<string, string> = {
  raw: "every reading",
  "1m": "1-minute averages",
  "5m": "5-minute averages",
  "15m": "15-minute averages",
  "1h": "1-hour averages",
  "6h": "6-hour averages",
  "1d": "daily averages",
};

export default function TrendsPage({ params }: PageProps<"/devices/[id]/trends">) {
  const { id } = use(params);
  const sp = useSearchParams();
  const router = useRouter();
  const { data: latest } = useLatest(id);
  const tz = latest?.device.timezone ?? "Asia/Kolkata";
  const channels = latest?.channels ?? [];

  const runId = sp.get("run");
  const [preset, setPreset] = useState<PresetKey>(runId ? "run" : sp.get("from") ? "custom" : "8h");
  const [selected, setSelected] = useState<number[] | null>(
    sp.get("ch") ? sp.get("ch")!.split(",").map(Number).filter((n) => n >= 1 && n <= 24) : null,
  );
  const [customFrom, setCustomFrom] = useState<string>("");
  const [customTo, setCustomTo] = useState<string>("");
  const [showAmbient, setShowAmbient] = useState(false);
  const [showLimits, setShowLimits] = useState(true);
  const [tick, setTick] = useState(() => Date.now());

  // default channel selection: all enabled
  useEffect(() => {
    if (selected == null && channels.length) setSelected(channels.filter((c) => c.enabled).map((c) => c.chNo));
  }, [channels, selected]);

  // initialise custom inputs once tz is known
  useEffect(() => {
    if (!latest || customFrom) return;
    const f = sp.get("from");
    const t = sp.get("to");
    setCustomFrom(toLocalInput(f ? new Date(f) : Date.now() - 24 * 3600_000, tz));
    setCustomTo(toLocalInput(t ? new Date(t) : Date.now(), tz));
  }, [latest, tz, customFrom, sp]);

  // relative presets roll forward every 30 s
  useEffect(() => {
    if (preset === "custom" || preset === "run") return;
    const t = setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [preset]);

  const { data: runs } = useQuery({
    queryKey: ["runs", id],
    queryFn: () => api<{ runs: RunRow[] }>(`/api/v1/runs${qs({ device: id })}`).then((r) => r.runs),
    enabled: preset === "run" || !!runId,
  });
  const run = runs?.find((r) => r.id === runId) ?? null;

  const [from, to] = useMemo((): [Date | null, Date | null] => {
    if (preset === "run") {
      if (!run) return [null, null];
      return [new Date(run.startedAt), run.endedAt ? new Date(run.endedAt) : new Date(tick)];
    }
    if (preset === "custom") {
      try {
        if (!customFrom || !customTo) return [null, null];
        return [zonedLocalToUtc(customFrom, tz), zonedLocalToUtc(customTo, tz)];
      } catch {
        return [null, null];
      }
    }
    const p = PRESETS.find((x) => x.key === preset)!;
    const end = Math.ceil(tick / 60_000) * 60_000;
    return [new Date(end - p.ms), new Date(end)];
  }, [preset, run, customFrom, customTo, tz, tick]);

  const chs = selected ?? [];
  const live = preset !== "custom" && !(preset === "run" && run?.endedAt);
  const { data, isFetching, error } = useSeries(id, from, to, chs, live);

  const downloadHref = (format: "csv" | "xlsx") =>
    from && to
      ? `/devices/${id}/export${qs({ from: from.toISOString(), to: to.toISOString(), ch: chs, format, run: preset === "run" ? runId : undefined })}`
      : "#";

  return (
    <div>
      <PageHeader
        title={`Trends · ${latest?.device.name ?? ""}`}
        sub={
          from && to
            ? `${formatDateTime(from, tz)} – ${formatDateTime(to, tz)} (${tz})${data ? ` · ${BUCKET_LABEL[data.bucket] ?? data.bucket}` : ""}`
            : " "
        }
      >
        <Button variant="outline" size="sm" asChild>
          <Link href={downloadHref("xlsx")}>
            <Download className="size-4" /> Download this view
          </Link>
        </Button>
      </PageHeader>

      <Card className="mb-3 gap-3 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Time range">
            {PRESETS.map((p) => (
              <Button
                key={p.key}
                size="sm"
                variant={preset === p.key ? "default" : "outline"}
                onClick={() => {
                  setPreset(p.key);
                  setTick(Date.now());
                  if (runId) router.replace(`/devices/${id}/trends`);
                }}
              >
                Last {p.label}
              </Button>
            ))}
            <Button size="sm" variant={preset === "custom" ? "default" : "outline"} onClick={() => setPreset("custom")}>
              Custom
            </Button>
            {run && (
              <Button size="sm" variant={preset === "run" ? "default" : "outline"} onClick={() => setPreset("run")}>
                Run: {run.name}
              </Button>
            )}
          </div>
          {preset === "custom" && (
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label className="text-xs" htmlFor="from">From ({tz})</Label>
                <Input id="from" type="datetime-local" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 w-52" />
              </div>
              <div>
                <Label className="text-xs" htmlFor="to">To</Label>
                <Input id="to" type="datetime-local" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-8 w-52" />
              </div>
            </div>
          )}
          <div className="ml-auto flex items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              <Switch checked={showLimits} onCheckedChange={setShowLimits} /> Limits
            </label>
            <label className="flex items-center gap-2">
              <Switch checked={showAmbient} onCheckedChange={setShowAmbient} /> Ambient
            </label>
            <RefreshCw className={cn("size-4 text-muted-foreground", isFetching && "animate-spin")} aria-label={isFetching ? "loading" : "idle"} />
          </div>
        </div>
        <details open={chs.length === 0 || !!sp.get("ch")} className="group">
          <summary className="cursor-pointer text-sm font-medium select-none">Channels ({chs.length})</summary>
          <div className="mt-2">
            <ChannelPicker channels={channels} selected={chs} onChange={setSelected} colours />
          </div>
        </details>
      </Card>

      <Card className="mb-3 p-2">
        {error ? (
          <p className="p-4 text-sm text-alarm">{(error as Error).message}</p>
        ) : !chs.length ? (
          <p className="p-4 text-sm text-muted-foreground">Pick at least one channel.</p>
        ) : data ? (
          data.ts.length ? (
            <TrendChart data={data} channels={channels} tz={tz} showAmbient={showAmbient} showLimits={showLimits} />
          ) : (
            <p className="p-8 text-center text-sm text-muted-foreground">No data in this range.</p>
          )
        ) : (
          <Skeleton className="h-[420px]" />
        )}
      </Card>

      {data && data.stats.length > 0 && (
        <Card className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead className="text-right">Min</TableHead>
                <TableHead className="text-right">Avg</TableHead>
                <TableHead className="text-right">Max</TableHead>
                <TableHead className="text-right">Limits</TableHead>
                <TableHead className="text-right">Readings</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.stats.map((s) => {
                const c = channels.find((x) => x.chNo === s.ch);
                const d = c?.decimals ?? 1;
                const over = c?.highLimit != null && s.max != null && s.max > c.highLimit;
                const under = c?.lowLimit != null && s.min != null && s.min < c.lowLimit;
                return (
                  <TableRow key={s.ch}>
                    <TableCell>
                      <span className="mr-2 inline-block size-2.5 rounded-full" style={{ background: colourFor(s.ch) }} />
                      <span className="font-mono text-xs text-muted-foreground">CH{String(s.ch).padStart(2, "0")}</span> {c?.name}
                    </TableCell>
                    <TableCell className={cn("text-right tabular", under && "font-semibold text-alarm")}>{formatValue(s.min, d)}</TableCell>
                    <TableCell className="text-right tabular">{formatValue(s.avg, d)}</TableCell>
                    <TableCell className={cn("text-right tabular", over && "font-semibold text-alarm")}>{formatValue(s.max, d)}</TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground tabular">
                      {c?.lowLimit ?? "–"} / {c?.highLimit ?? "–"} {c?.unit}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground tabular">{s.count.toLocaleString("en-IN")}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
