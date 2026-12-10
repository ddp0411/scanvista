"use client";
import { valueState, STATUS } from "@/lib/status";
import type { DeviceLatest } from "@/lib/types";
import { ChannelTile } from "./channel-tile";

export function TileGrid({ data }: { data: DeviceLatest }) {
  const { reading, channels, device, spark } = data;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
      {channels.map((ch) => {
        const i = ch.chNo - 1;
        const v = reading?.vals[i] ?? null;
        const code = reading?.status[i] ?? null;
        let state = reading ? valueState(v, code ?? STATUS.DISABLED, ch) : ch.enabled ? "nodata" : "disabled";
        if (!device.online && state !== "disabled") state = "offline";
        return (
          <ChannelTile
            key={ch.chNo}
            ch={ch}
            value={v}
            code={code}
            state={state}
            spark={spark.vals[i] ?? []}
            href={`/devices/${device.id}/trends?ch=${ch.chNo}`}
          />
        );
      })}
    </div>
  );
}
