"use client";
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, LineChart, Play, Square } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { useNow } from "@/components/common/use-now";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useCan, useMe } from "@/hooks/use-me";
import { useDevices } from "@/hooks/use-latest";
import { api } from "@/lib/api";
import { formatDateTime, formatDuration } from "@/lib/time";
import type { RunRow } from "@/lib/types";

export default function RunsPage() {
  const me = useMe();
  const canRun = useCan("operator");
  const qc = useQueryClient();
  const now = useNow(10_000);
  const { data: devices } = useDevices();
  const [deviceId, setDeviceId] = useState<string>("");
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const { data: runs } = useQuery({
    queryKey: ["runs"],
    queryFn: () => api<{ runs: RunRow[] }>("/api/v1/runs").then((r) => r.runs),
    refetchInterval: 15_000,
  });
  const tzOf = (id: string) => devices?.find((d) => d.id === id)?.timezone ?? me.orgTz;
  const dev = deviceId || devices?.[0]?.id || "";

  const start = useMutation({
    mutationFn: () => api(`/api/v1/devices/${dev}/runs`, { method: "POST", json: { name, notes: notes || undefined } }),
    onSuccess: () => {
      toast.success("Run started");
      setName("");
      setNotes("");
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const stop = useMutation({
    mutationFn: (id: string) => api(`/api/v1/runs/${id}`, { method: "PATCH", json: { action: "stop" } }),
    onSuccess: () => {
      toast.success("Run stopped");
      qc.invalidateQueries({ queryKey: ["runs"] });
      qc.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div>
      <PageHeader title="Runs / batches" sub="Mark the start and end of a batch to chart or download just that period." />
      {canRun && (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle className="text-base">Start a run</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim() && dev) start.mutate();
              }}
            >
              <div>
                <Label className="text-xs">Device</Label>
                <Select value={dev} onValueChange={setDeviceId}>
                  <SelectTrigger className="w-48"><SelectValue placeholder="Device" /></SelectTrigger>
                  <SelectContent>
                    {devices?.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-56 flex-1">
                <Label htmlFor="runname" className="text-xs">Run name</Label>
                <Input id="runname" placeholder="e.g. Furnace batch 42" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
              </div>
              <div className="min-w-56 flex-1">
                <Label htmlFor="runnotes" className="text-xs">Notes (optional)</Label>
                <Textarea id="runnotes" rows={1} className="min-h-8" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              <Button type="submit" disabled={start.isPending || !name.trim()}>
                <Play className="size-4" /> Start
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Run</TableHead>
              <TableHead>Device</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Ended</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs?.length === 0 && (
              <TableRow><TableCell colSpan={6} className="text-muted-foreground">No runs yet.</TableCell></TableRow>
            )}
            {runs?.map((r) => {
              const tz = tzOf(r.deviceId);
              const end = r.endedAt ? new Date(r.endedAt).getTime() : now;
              return (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="font-medium">{r.name}</div>
                    {r.notes && <div className="max-w-64 truncate text-xs text-muted-foreground" title={r.notes}>{r.notes}</div>}
                  </TableCell>
                  <TableCell>{r.deviceName}</TableCell>
                  <TableCell className="text-xs tabular">
                    {formatDateTime(r.startedAt, tz)}
                    <div className="text-muted-foreground">{r.startedBy}</div>
                  </TableCell>
                  <TableCell className="text-xs tabular">
                    {r.endedAt ? (
                      <>
                        {formatDateTime(r.endedAt, tz)}
                        <div className="text-muted-foreground">{r.endedBy}</div>
                      </>
                    ) : (
                      <span className="font-semibold text-ok">Running</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs tabular">{formatDuration(end - new Date(r.startedAt).getTime())}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/devices/${r.deviceId}/trends?run=${r.id}`}><LineChart className="size-4" /> Chart</Link>
                      </Button>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/devices/${r.deviceId}/export?run=${r.id}`}><Download className="size-4" /> Export</Link>
                      </Button>
                      {canRun && !r.endedAt && (
                        <Button size="sm" variant="destructive" onClick={() => stop.mutate(r.id)} disabled={stop.isPending}>
                          <Square className="size-4" /> Stop
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
