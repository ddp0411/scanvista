"use client";
import Link from "next/link";
import { PageHeader } from "@/components/common/page-header";
import { useNow } from "@/components/common/use-now";
import { DeviceCard } from "@/components/devices/device-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCan } from "@/hooks/use-me";
import { useDevices } from "@/hooks/use-latest";

export default function OverviewPage() {
  const { data, isLoading, error } = useDevices();
  const now = useNow(1000);
  const isAdmin = useCan("admin");
  const bySite = new Map<string, NonNullable<typeof data>>();
  for (const d of data ?? []) bySite.set(d.siteName, [...(bySite.get(d.siteName) ?? []), d]);
  const online = data?.filter((d) => d.online).length ?? 0;
  const alarms = data?.reduce((n, d) => n + d.activeAlarms, 0) ?? 0;

  return (
    <div>
      <PageHeader
        title="Overview"
        sub={data ? `${data.length} device${data.length === 1 ? "" : "s"} · ${online} online · ${alarms} active alarm${alarms === 1 ? "" : "s"}` : " "}
      />
      {error && <p className="text-sm text-alarm">{(error as Error).message}</p>}
      {isLoading && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      )}
      {data && data.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No devices yet.{" "}
          {isAdmin ? (
            <Link className="underline" href="/settings/devices">
              Add a device
            </Link>
          ) : (
            "Ask an administrator to add one."
          )}
        </p>
      )}
      {[...bySite.entries()].map(([site, devs]) => (
        <section key={site} className="mb-6">
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase">{site}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {devs.map((d) => (
              <DeviceCard key={d.id} d={d} now={now} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
