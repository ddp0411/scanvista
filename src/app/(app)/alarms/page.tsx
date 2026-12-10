"use client";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Download } from "lucide-react";
import { toast } from "sonner";
import { channelLabel } from "@/lib/status";
import { PageHeader } from "@/components/common/page-header";
import { useNow } from "@/components/common/use-now";
import { AlarmTypeBadge } from "@/components/devices/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-me";
import { useDevices } from "@/hooks/use-latest";
import { api, qs } from "@/lib/api";
import { formatValue } from "@/lib/status";
import { formatDateTime, formatDuration } from "@/lib/time";
import type { AlarmListRow } from "@/lib/types";
import { cn } from "@/lib/utils";

function AlarmsInner() {
  const sp = useSearchParams();
  const [device, setDevice] = useState(sp.get("device") ?? "all");
  const [type, setType] = useState("all");
  const [active, setActive] = useState(sp.get("active") === "1" ? "1" : "all");
  const [ackFor, setAckFor] = useState<AlarmListRow | null>(null);
  const [note, setNote] = useState("");
  const canAck = useCan("operator");
  const now = useNow(10_000);
  const qc = useQueryClient();
  const { data: devices } = useDevices();

  const filters = {
    device: device === "all" ? undefined : device,
    type: type === "all" ? undefined : type,
    active: active === "all" ? undefined : active,
  };
  const { data, isLoading } = useQuery({
    queryKey: ["alarms", filters],
    queryFn: () => api<{ alarms: AlarmListRow[] }>(`/api/v1/alarms${qs(filters)}`).then((r) => r.alarms),
    refetchInterval: 10_000,
  });

  const ack = useMutation({
    mutationFn: (a: AlarmListRow) => api(`/api/v1/alarms/${a.id}/ack`, { method: "POST", json: { note: note || undefined } }),
    onSuccess: () => {
      toast.success("Alarm acknowledged");
      setAckFor(null);
      setNote("");
      qc.invalidateQueries({ queryKey: ["alarms"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div>
      <PageHeader title="Alarm log" sub="High/low limits, sensor faults and offline devices">
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/v1/alarms${qs({ ...filters, format: "csv", limit: 5000 })}`}>
            <Download className="size-4" /> Export CSV
          </a>
        </Button>
      </PageHeader>
      <Card className="mb-3 flex flex-row flex-wrap gap-2 p-3">
        <Select value={device} onValueChange={setDevice}>
          <SelectTrigger className="w-48" aria-label="Device"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All devices</SelectItem>
            {devices?.map((d) => (
              <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-40" aria-label="Type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {["HIGH", "LOW", "FAULT", "OFFLINE"].map((t) => (
              <SelectItem key={t} value={t}>{t}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={active} onValueChange={setActive}>
          <SelectTrigger className="w-40" aria-label="State"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Active and closed</SelectItem>
            <SelectItem value="1">Active only</SelectItem>
            <SelectItem value="0">Closed only</SelectItem>
          </SelectContent>
        </Select>
      </Card>
      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Type</TableHead>
              <TableHead>Device / channel</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Ended</TableHead>
              <TableHead className="text-right">Peak</TableHead>
              <TableHead className="text-right">Limit</TableHead>
              <TableHead>Acknowledged</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow><TableCell colSpan={8} className="text-muted-foreground">Loading…</TableCell></TableRow>
            )}
            {data?.length === 0 && (
              <TableRow><TableCell colSpan={8} className="text-muted-foreground">No alarms.</TableCell></TableRow>
            )}
            {data?.map((a) => (
              <TableRow key={a.id} className={cn(!a.endedAt && "bg-alarm/5")}>
                <TableCell><AlarmTypeBadge type={a.type} code={a.faultCode} /></TableCell>
                <TableCell>
                  <div className="font-medium">{a.deviceName}</div>
                  <div className="text-xs text-muted-foreground">{a.chNo ? channelLabel(a.chNo, a.chName) : a.siteName}</div>
                </TableCell>
                <TableCell className="text-xs whitespace-nowrap tabular">{formatDateTime(a.startedAt, a.timezone)}</TableCell>
                <TableCell className="text-xs whitespace-nowrap tabular">
                  {a.endedAt ? (
                    <>
                      {formatDateTime(a.endedAt, a.timezone)}
                      <div className="text-muted-foreground">{formatDuration(new Date(a.endedAt).getTime() - new Date(a.startedAt).getTime())}</div>
                    </>
                  ) : (
                    <span className="font-semibold text-alarm">Active · {formatDuration(now - new Date(a.startedAt).getTime())}</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular">{a.peakValue != null ? `${formatValue(a.peakValue, 1)} ${a.unit ?? ""}` : "—"}</TableCell>
                <TableCell className="text-right tabular">{a.limitValue != null ? formatValue(a.limitValue, 1) : "—"}</TableCell>
                <TableCell className="text-xs">
                  {a.acknowledgedAt ? (
                    <>
                      {a.acknowledgedBy}
                      <div className="text-muted-foreground tabular">{formatDateTime(a.acknowledgedAt, a.timezone)}</div>
                      {a.note && <div className="max-w-56 truncate italic" title={a.note}>“{a.note}”</div>}
                    </>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell>
                  {canAck && !a.acknowledgedAt && (
                    <Button size="sm" variant="outline" onClick={() => setAckFor(a)}>
                      <CheckCheck className="size-4" /> Acknowledge
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <Dialog open={!!ackFor} onOpenChange={(o) => !o && setAckFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Acknowledge alarm</DialogTitle>
          </DialogHeader>
          {ackFor && (
            <p className="text-sm">
              {ackFor.type} on {ackFor.deviceName} {ackFor.chNo ? channelLabel(ackFor.chNo, ackFor.chName) : ""} since{" "}
              {formatDateTime(ackFor.startedAt, ackFor.timezone)}
            </p>
          )}
          <Textarea placeholder="Note (optional), e.g. cause or action taken" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAckFor(null)}>Cancel</Button>
            <Button onClick={() => ackFor && ack.mutate(ackFor)} disabled={ack.isPending}>Acknowledge</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AlarmsPage() {
  return (
    <Suspense>
      <AlarmsInner />
    </Suspense>
  );
}
