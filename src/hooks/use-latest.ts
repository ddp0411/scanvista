"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { DeviceLatest, DeviceListItem } from "@/lib/types";

export const LIVE_MS = 5_000;

export function useDevices() {
  return useQuery({
    queryKey: ["devices"],
    queryFn: () => api<{ devices: DeviceListItem[] }>("/api/v1/devices").then((r) => r.devices),
    refetchInterval: LIVE_MS,
  });
}

export function useLatest(deviceId: string) {
  return useQuery({
    queryKey: ["latest", deviceId],
    queryFn: () => api<DeviceLatest>(`/api/v1/devices/${deviceId}/latest`),
    refetchInterval: LIVE_MS,
  });
}
