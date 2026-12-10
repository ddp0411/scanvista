"use client";
import ReactECharts from "echarts-for-react";
import { useTheme } from "next-themes";
import { useMemo } from "react";
import { channelLabel, formatValue } from "@/lib/status";
import { tzOffsetMinutes } from "@/lib/time";
import type { ChannelCfg, SeriesResult } from "@/lib/types";
import { colourFor } from "./colours";

const p2 = (n: number) => String(n).padStart(2, "0");

export default function TrendChart({
  data,
  channels,
  tz,
  showAmbient,
  showLimits,
  height = 420,
}: {
  data: SeriesResult;
  channels: ChannelCfg[];
  tz: string;
  showAmbient: boolean;
  showLimits: boolean;
  height?: number;
}) {
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";

  const option = useMemo(() => {
    // Shift timestamps so the browser-local axis shows the site's wall clock.
    const now = Date.parse(data.to);
    const shift = (tzOffsetMinutes(now, tz) + new Date(now).getTimezoneOffset()) * 60000;
    const xs = data.ts.map((t) => t + shift);
    const fmtFull = (v: number) => {
      const d = new Date(v);
      return `${p2(d.getDate())}-${p2(d.getMonth() + 1)}-${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    };
    const cfg = new Map(channels.map((c) => [c.chNo, c]));
    const text = dark ? "#cbd5e1" : "#334155";
    const grid = dark ? "rgba(148,163,184,0.15)" : "rgba(100,116,139,0.18)";

    const series: object[] = data.channels.map((s) => {
      const c = cfg.get(s.ch);
      const colour = colourFor(s.ch);
      const marks: object[] = [];
      if (showLimits && c?.highLimit != null) marks.push({ yAxis: c.highLimit, name: `H ${c.highLimit}` });
      if (showLimits && c?.lowLimit != null) marks.push({ yAxis: c.lowLimit, name: `L ${c.lowLimit}` });
      return {
        name: channelLabel(s.ch, c?.name),
        type: "line",
        showSymbol: false,
        connectNulls: false,
        sampling: "lttb",
        lineStyle: { width: 1.6 },
        color: colour,
        emphasis: { focus: "series" },
        data: xs.map((x, i) => [x, s.avg[i]]),
        markLine: marks.length
          ? {
              silent: true,
              symbol: "none",
              lineStyle: { type: "dashed", color: colour, opacity: 0.7 },
              label: { formatter: "{b}", color: colour, fontSize: 10 },
              data: marks,
            }
          : undefined,
      };
    });
    if (showAmbient) {
      series.push({
        name: "Ambient",
        type: "line",
        showSymbol: false,
        connectNulls: false,
        lineStyle: { width: 1.2, type: "dotted" },
        color: dark ? "#94a3b8" : "#64748b",
        data: xs.map((x, i) => [x, data.ambient[i]]),
      });
    }

    return {
      animation: false,
      backgroundColor: "transparent",
      textStyle: { color: text, fontFamily: "ui-sans-serif, system-ui, Segoe UI, sans-serif" },
      grid: { left: 56, right: 24, top: 36, bottom: 76 },
      legend: { type: "scroll", top: 0, left: 8, width: "80%", textStyle: { color: text } },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "line" },
        confine: true,
        valueFormatter: undefined,
        formatter: (params: { axisValue: number; marker: string; seriesName: string; value: [number, number | null] }[]) => {
          if (!params.length) return "";
          const rows = params
            .filter((p) => p.value[1] != null || p.seriesName !== "Ambient")
            .map((p) => {
              const chNo = Number(/^CH(\d+)/.exec(p.seriesName)?.[1] ?? 0);
              const c = cfg.get(chNo);
              const v = p.value[1];
              return `${p.marker}${p.seriesName}: <b>${v == null ? "—" : formatValue(v, c?.decimals ?? 1)}</b> ${c?.unit ?? ""}`;
            });
          return `<div style="font-size:12px"><b>${fmtFull(params[0].axisValue)}</b><br/>${rows.join("<br/>")}</div>`;
        },
      },
      xAxis: {
        type: "time",
        axisLabel: {
          color: text,
          hideOverlap: true,
          formatter: (v: number) => {
            const d = new Date(v);
            return d.getHours() === 0 && d.getMinutes() === 0
              ? `${p2(d.getDate())}-${p2(d.getMonth() + 1)}`
              : `${p2(d.getHours())}:${p2(d.getMinutes())}`;
          },
        },
        axisLine: { lineStyle: { color: grid } },
        splitLine: { show: true, lineStyle: { color: grid } },
      },
      yAxis: {
        type: "value",
        scale: true,
        axisLabel: { color: text },
        splitLine: { lineStyle: { color: grid } },
      },
      dataZoom: [
        { type: "inside", throttle: 50 },
        {
          type: "slider",
          bottom: 16,
          height: 26,
          textStyle: { color: text },
          labelFormatter: (v: number) => fmtFull(v).slice(0, 16),
        },
      ],
      toolbox: {
        right: 8,
        top: 0,
        feature: { dataZoom: { yAxisIndex: "none" }, restore: {}, saveAsImage: { name: "scanvista-trend" } },
        iconStyle: { borderColor: text },
      },
      series,
    };
  }, [data, channels, tz, showAmbient, showLimits, dark]);

  return <ReactECharts option={option} notMerge style={{ height, width: "100%" }} opts={{ renderer: "canvas" }} />;
}
