"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, qs } from "@/lib/api";
import type { SeriesResult } from "@/lib/types";

export function useSeries(deviceId: string, from: Date | null, to: Date | null, chs: number[], live: boolean) {
  return useQuery({
    queryKey: ["series", deviceId, from?.toISOString(), to?.toISOString(), chs.join(",")],
    queryFn: () =>
      api<SeriesResult>(
        `/api/v1/devices/${deviceId}/series${qs({ from: from!.toISOString(), to: to!.toISOString(), ch: chs, bucket: "auto" })}`,
      ),
    enabled: !!from && !!to && chs.length > 0,
    placeholderData: keepPreviousData,
    refetchInterval: live ? 30_000 : false,
  });
}
