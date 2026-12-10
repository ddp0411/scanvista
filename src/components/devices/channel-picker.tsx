"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import type { ChannelCfg } from "@/lib/types";
import { colourFor } from "@/components/charts/colours";

export function ChannelPicker({
  channels,
  selected,
  onChange,
  colours = false,
}: {
  channels: ChannelCfg[];
  selected: number[];
  onChange: (chs: number[]) => void;
  colours?: boolean;
}) {
  const set = new Set(selected);
  const toggle = (n: number) => {
    const s = new Set(set);
    if (s.has(n)) s.delete(n);
    else s.add(n);
    onChange([...s].sort((a, b) => a - b));
  };
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => onChange(channels.filter((c) => c.enabled).map((c) => c.chNo))}>
          All
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([])}>
          None
        </Button>
        <span className="text-xs text-muted-foreground">{selected.length} selected</span>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {channels.map((c) => (
          <label key={c.chNo} className="flex min-w-0 cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted/60">
            <Checkbox checked={set.has(c.chNo)} onCheckedChange={() => toggle(c.chNo)} aria-label={`Channel ${c.chNo}`} />
            {colours && <span className="size-2.5 shrink-0 rounded-full" style={{ background: colourFor(c.chNo) }} />}
            <span className="font-mono text-xs text-muted-foreground tabular">{String(c.chNo).padStart(2, "0")}</span>
            <span className={`truncate ${c.enabled ? "" : "text-muted-foreground line-through"}`}>{c.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
