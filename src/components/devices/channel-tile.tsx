"use client";
import Link from "next/link";
import { Sparkline } from "@/components/charts/sparkline";
import { formatValue, statusLabel, type TileState } from "@/lib/status";
import type { ChannelCfg } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATE: Record<TileState, { box: string; value: string; label: string }> = {
  ok: { box: "border-ok/50", value: "text-foreground", label: "OK" },
  warn: { box: "border-warn bg-warn/10", value: "text-foreground", label: "Near limit" },
  alarm: { box: "border-alarm bg-alarm/10", value: "text-alarm", label: "Alarm" },
  fault: { box: "border-alarm bg-alarm/10", value: "text-alarm", label: "Fault" },
  disabled: { box: "border-dashed border-border opacity-60", value: "text-muted-foreground", label: "Disabled" },
  offline: { box: "border-idle/40", value: "text-muted-foreground", label: "Offline" },
  nodata: { box: "border-border", value: "text-muted-foreground", label: "No data" },
};

export function ChannelTile({
  ch,
  value,
  code,
  state,
  spark,
  href,
}: {
  ch: ChannelCfg;
  value: number | null;
  code: number | null;
  state: TileState;
  spark: (number | null)[];
  href: string;
}) {
  const s = STATE[state];
  const text =
    state === "disabled" ? "OFF" : state === "fault" ? statusLabel(code) : formatValue(value, ch.decimals);
  return (
    <Link
      href={href}
      title={`${s.label}${ch.lowLimit != null ? ` · low ${ch.lowLimit}` : ""}${ch.highLimit != null ? ` · high ${ch.highLimit}` : ""}`}
      data-state={state}
      data-testid="channel-tile"
      data-ch={ch.chNo}
      className={cn(
        "group relative flex min-h-[104px] flex-col rounded-lg border-2 bg-card p-2.5 transition-colors hover:border-primary/60",
        s.box,
      )}
    >
      <div className="flex items-baseline gap-1.5 text-xs">
        <span className="font-mono text-muted-foreground tabular">{String(ch.chNo).padStart(2, "0")}</span>
        <span className="truncate font-medium" title={ch.name}>
          {ch.name}
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className={cn("text-[28px] leading-none font-semibold tracking-tight tabular sm:text-[30px]", s.value)}>{text}</span>
        {state !== "fault" && state !== "disabled" && value != null ? (
          <span className="text-xs text-muted-foreground">{ch.unit}</span>
        ) : null}
      </div>
      <div className="mt-auto flex items-end justify-between gap-2 pt-1">
        <span className="text-[10px] leading-tight text-muted-foreground tabular">
          {ch.lowLimit != null ? `L ${ch.lowLimit}` : ""}
          {ch.lowLimit != null && ch.highLimit != null ? " · " : ""}
          {ch.highLimit != null ? `H ${ch.highLimit}` : ""}
        </span>
        <Sparkline
          values={spark}
          high={ch.highLimit}
          low={ch.lowLimit}
          className={cn("h-6 w-20 shrink-0", state === "alarm" || state === "fault" ? "text-alarm" : "text-primary/70")}
        />
      </div>
    </Link>
  );
}
