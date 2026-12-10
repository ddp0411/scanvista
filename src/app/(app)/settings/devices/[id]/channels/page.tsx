"use client";
import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ClipboardPaste, Save } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { AdminOnly } from "@/components/settings/admin-only";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import type { ChannelCfg } from "@/lib/types";

type Row = Omit<ChannelCfg, "lowLimit" | "highLimit" | "hysteresis" | "decimals"> & {
  decimals: string;
  lowLimit: string;
  highLimit: string;
  hysteresis: string;
};

const toRow = (c: ChannelCfg): Row => ({
  ...c,
  decimals: String(c.decimals),
  lowLimit: c.lowLimit == null ? "" : String(c.lowLimit),
  highLimit: c.highLimit == null ? "" : String(c.highLimit),
  hysteresis: String(c.hysteresis),
});

const num = (s: string) => (s.trim() === "" ? null : Number(s));

export default function ChannelsPage({ params }: PageProps<"/settings/devices/[id]/channels">) {
  const { id } = use(params);
  const { data: dev } = useQuery({
    queryKey: ["device", id],
    queryFn: () => api<{ device: { name: string; channelCount: number } }>(`/api/v1/devices/${id}`).then((r) => r.device),
  });
  const { data, dataUpdatedAt } = useQuery({
    queryKey: ["channels", id],
    queryFn: () => api<{ channels: ChannelCfg[] }>(`/api/v1/devices/${id}/channels`).then((r) => r.channels),
    refetchOnWindowFocus: false, // do not wipe unsaved edits
  });
  return (
    <AdminOnly>
      {data && <ChannelsEditor key={dataUpdatedAt} id={id} deviceName={dev?.name ?? ""} initial={data} />}
    </AdminOnly>
  );
}

function ChannelsEditor({ id, deviceName, initial }: { id: string; deviceName: string; initial: ChannelCfg[] }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<Row[]>(() => initial.map(toRow));
  const [paste, setPaste] = useState<string | null>(null);

  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = useMutation({
    mutationFn: () => {
      for (const r of rows) {
        for (const [k, v] of [["low", r.lowLimit], ["high", r.highLimit], ["hysteresis", r.hysteresis], ["decimals", r.decimals]] as const) {
          if (v.trim() !== "" && !Number.isFinite(Number(v))) throw new Error(`CH${r.chNo}: ${k} is not a number`);
        }
      }
      return api(`/api/v1/devices/${id}/channels`, {
        method: "PUT",
        json: {
          channels: rows.map((r) => ({
            chNo: r.chNo,
            name: r.name.trim() || `CH${String(r.chNo).padStart(2, "0")}`,
            unit: r.unit,
            decimals: Number(r.decimals || 1),
            enabled: r.enabled,
            lowLimit: num(r.lowLimit),
            highLimit: num(r.highLimit),
            hysteresis: Number(r.hysteresis || 0),
          })),
        },
      });
    },
    onSuccess: () => {
      toast.success("Channels saved. The logger picks up names within 10 minutes.");
      qc.invalidateQueries({ queryKey: ["channels", id] });
      qc.invalidateQueries({ queryKey: ["latest", id] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const applyPaste = () => {
    const names = (paste ?? "").split(/\r?\n/).map((s) => s.split("\t")[0].trim());
    setRows((r) => r.map((x, i) => (names[i] ? { ...x, name: names[i].slice(0, 60) } : x)));
    setPaste(null);
  };

  return (
    <>
      <PageHeader title={`Channels · ${deviceName}`} sub="Names, units and alarm limits. Leave a limit empty for no alarm.">
        <Button variant="outline" asChild>
          <Link href="/settings/devices"><ArrowLeft className="size-4" /> Devices</Link>
        </Button>
        <Button variant="outline" onClick={() => setPaste("")}><ClipboardPaste className="size-4" /> Paste names</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending}><Save className="size-4" /> Save</Button>
      </PageHeader>
      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">Ch</TableHead>
              <TableHead>Name</TableHead>
              <TableHead className="w-20">Unit</TableHead>
              <TableHead className="w-20">Decimals</TableHead>
              <TableHead className="w-16">On</TableHead>
              <TableHead className="w-24">Low limit</TableHead>
              <TableHead className="w-24">High limit</TableHead>
              <TableHead className="w-24">Hysteresis</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={r.chNo}>
                <TableCell className="font-mono text-xs tabular">{String(r.chNo).padStart(2, "0")}</TableCell>
                <TableCell><Input aria-label={`CH${r.chNo} name`} value={r.name} maxLength={60} onChange={(e) => set(i, { name: e.target.value })} className="h-8 min-w-40" /></TableCell>
                <TableCell><Input aria-label={`CH${r.chNo} unit`} value={r.unit} maxLength={16} onChange={(e) => set(i, { unit: e.target.value })} className="h-8" /></TableCell>
                <TableCell><Input aria-label={`CH${r.chNo} decimals`} type="number" min={0} max={4} value={r.decimals} onChange={(e) => set(i, { decimals: e.target.value })} className="h-8" /></TableCell>
                <TableCell><Checkbox aria-label={`CH${r.chNo} enabled`} checked={r.enabled} onCheckedChange={(v) => set(i, { enabled: v === true })} /></TableCell>
                <TableCell><Input aria-label={`CH${r.chNo} low`} inputMode="decimal" value={r.lowLimit} onChange={(e) => set(i, { lowLimit: e.target.value })} className="h-8" /></TableCell>
                <TableCell><Input aria-label={`CH${r.chNo} high`} inputMode="decimal" value={r.highLimit} onChange={(e) => set(i, { highLimit: e.target.value })} className="h-8" /></TableCell>
                <TableCell><Input aria-label={`CH${r.chNo} hysteresis`} inputMode="decimal" value={r.hysteresis} onChange={(e) => set(i, { hysteresis: e.target.value })} className="h-8" /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <p className="mt-2 text-xs text-muted-foreground">
        Hysteresis: a HIGH alarm clears only when the value drops below (high limit − hysteresis); a LOW alarm clears above (low limit + hysteresis).
      </p>
      <Dialog open={paste != null} onOpenChange={(o) => !o && setPaste(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Paste channel names</DialogTitle>
            <DialogDescription>One name per line, starting with channel 1 (you can copy a column from Excel).</DialogDescription>
          </DialogHeader>
          <Textarea rows={12} value={paste ?? ""} onChange={(e) => setPaste(e.target.value)} placeholder={"Furnace Top\nFurnace Bottom\n…"} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaste(null)}>Cancel</Button>
            <Button onClick={applyPaste}>Apply (then Save)</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
