"use client";
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { useNow } from "@/components/common/use-now";
import { OnlineBadge } from "@/components/devices/status-badge";
import { AdminOnly } from "@/components/settings/admin-only";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDevices } from "@/hooks/use-latest";
import { api } from "@/lib/api";
import { ago, formatDateTime } from "@/lib/time";
import type { DeviceListItem, Site } from "@/lib/types";

interface Draft {
  id?: string;
  siteId: string;
  name: string;
  model: string;
  serialNo: string;
  slaveId: number;
  channelCount: 16 | 24;
  intervalS: number;
  firmwareNote: string;
  isActive: boolean;
}

interface KeyRow {
  id: string;
  keyPrefix: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

function copy(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => toast.success("Copied"),
    () => toast.error("Copy failed - select the text and copy it by hand"),
  );
}

function loggerSnippet(key: string) {
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  return JSON.stringify(
    {
      platform_url: origin,
      platform_api_key: key,
      upload_enabled: true,
      upload_batch_size: 200,
      outbox_path: "outbox.sqlite3",
    },
    null,
    2,
  );
}

function KeysDialog({ device, onClose }: { device: DeviceListItem; onClose: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const { data: keys } = useQuery({
    queryKey: ["keys", device.id],
    queryFn: () => api<{ keys: KeyRow[] }>(`/api/v1/devices/${device.id}/keys`).then((r) => r.keys),
  });
  const create = useMutation({
    mutationFn: () => api<{ key: string }>(`/api/v1/devices/${device.id}/keys`, { method: "POST", json: { label: label || undefined } }),
    onSuccess: (r) => {
      setNewKey(r.key);
      setLabel("");
      qc.invalidateQueries({ queryKey: ["keys", device.id] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/v1/keys/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Key revoked");
      qc.invalidateQueries({ queryKey: ["keys", device.id] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>API keys · {device.name}</DialogTitle>
          <DialogDescription>The logger on the plant laptop uses a key to send readings. Each key is shown only once.</DialogDescription>
        </DialogHeader>
        {newKey ? (
          <div className="flex flex-col gap-2 rounded-lg border-2 border-warn bg-warn/10 p-3">
            <div className="text-sm font-semibold">New key: copy it now, it will not be shown again.</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded bg-background px-2 py-1 font-mono text-sm break-all" data-testid="new-key">{newKey}</code>
              <Button size="sm" variant="outline" onClick={() => copy(newKey)}><Copy className="size-4" /> Copy</Button>
            </div>
            <div className="text-sm">Logger setup: put these lines in <code>logger_config.json</code> (if the logger runs on this same laptop, <code>http://localhost:3000</code> also works):</div>
            <pre className="overflow-x-auto rounded bg-background p-2 text-xs">{loggerSnippet(newKey)}</pre>
            <Button size="sm" variant="outline" className="self-start" onClick={() => copy(loggerSnippet(newKey))}>
              <Copy className="size-4" /> Copy logger config
            </Button>
            <div className="text-xs text-muted-foreground">
              Old logger (before the update)? Set <code>&quot;http_post_url&quot;: &quot;{typeof window !== "undefined" ? window.location.origin : ""}/api/v1/ingest&quot;</code> and{" "}
              <code>&quot;http_headers&quot;: {"{"}&quot;Content-Type&quot;: &quot;application/json&quot;, &quot;Authorization&quot;: &quot;Bearer {newKey}&quot;{"}"}</code>.
            </div>
          </div>
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <div className="flex-1">
              <Label htmlFor="klabel" className="text-xs">Label (optional)</Label>
              <Input id="klabel" placeholder="e.g. Plant laptop 01" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <Button type="submit" disabled={create.isPending}><KeyRound className="size-4" /> Create key</Button>
          </form>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Key</TableHead>
              <TableHead>Label</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys?.map((k) => (
              <TableRow key={k.id} className={k.revokedAt ? "opacity-50" : ""}>
                <TableCell className="font-mono text-xs">{k.keyPrefix}…</TableCell>
                <TableCell>{k.label}</TableCell>
                <TableCell className="text-xs tabular">{formatDateTime(k.createdAt, device.timezone)}</TableCell>
                <TableCell className="text-xs tabular">{k.lastUsedAt ? formatDateTime(k.lastUsedAt, device.timezone) : "never"}</TableCell>
                <TableCell className="text-right">
                  {k.revokedAt ? (
                    <span className="text-xs">Revoked</span>
                  ) : (
                    <Button size="sm" variant="destructive" onClick={() => confirm("Revoke this key? The logger using it will stop uploading.") && revoke.mutate(k.id)}>
                      Revoke
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {keys?.length === 0 && (
              <TableRow><TableCell colSpan={5} className="text-muted-foreground">No keys yet.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function DevicesSettingsPage() {
  const qc = useQueryClient();
  const now = useNow(5000);
  const { data: devices } = useDevices();
  const { data: sites } = useQuery({ queryKey: ["sites"], queryFn: () => api<{ sites: Site[] }>("/api/v1/sites").then((r) => r.sites) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [keysFor, setKeysFor] = useState<DeviceListItem | null>(null);

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = { ...d, serialNo: d.serialNo || null, firmwareNote: d.firmwareNote || null };
      delete (body as { id?: string }).id;
      return d.id ? api(`/api/v1/devices/${d.id}`, { method: "PATCH", json: body }) : api("/api/v1/devices", { method: "POST", json: body });
    },
    onSuccess: () => {
      toast.success("Device saved");
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/v1/devices/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Device deleted");
      qc.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const blank = (): Draft => ({
    siteId: sites?.[0]?.id ?? "",
    name: "",
    model: "Masibus 85XX+",
    serialNo: "",
    slaveId: 1,
    channelCount: 24,
    intervalS: 5,
    firmwareNote: "",
    isActive: true,
  });

  return (
    <AdminOnly>
      <PageHeader title="Devices" sub="Scanners, their API keys and channels">
        <Button onClick={() => (sites?.length ? setDraft(blank()) : toast.error("Create a site first (Settings › Sites)"))}>
          <Plus className="size-4" /> Add device
        </Button>
      </PageHeader>
      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Device</TableHead>
              <TableHead>Site</TableHead>
              <TableHead>Channels</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Logger</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {devices?.map((d) => (
              <TableRow key={d.id} className={d.isActive ? "" : "opacity-60"}>
                <TableCell>
                  <div className="font-medium">{d.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {d.model} · slave {d.slaveId}
                    {d.serialNo ? ` · S/N ${d.serialNo}` : ""}
                    {!d.isActive ? " · inactive" : ""}
                  </div>
                </TableCell>
                <TableCell>{d.siteName}</TableCell>
                <TableCell className="tabular">
                  {d.enabledChannels}/{d.channelCount} · {d.intervalS} s
                </TableCell>
                <TableCell>
                  <OnlineBadge online={d.online} />
                  <div className="mt-1 text-xs text-muted-foreground">{ago(d.lastSeenAt, now)}</div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {d.loggerVersion ? `v${d.loggerVersion}` : "—"}
                  {d.loggerHostname ? ` · ${d.loggerHostname}` : ""}
                  {d.lastIp ? <div>{d.lastIp}</div> : null}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap justify-end gap-1">
                    <Button size="sm" variant="outline" onClick={() => setKeysFor(d)}><KeyRound className="size-4" /> Keys</Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/settings/devices/${d.id}/channels`}><ListChecks className="size-4" /> Channels</Link>
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Edit"
                      onClick={() =>
                        setDraft({
                          id: d.id,
                          siteId: d.siteId,
                          name: d.name,
                          model: d.model,
                          serialNo: d.serialNo ?? "",
                          slaveId: d.slaveId,
                          channelCount: d.channelCount as 16 | 24,
                          intervalS: d.intervalS,
                          firmwareNote: d.firmwareNote ?? "",
                          isActive: d.isActive,
                        })
                      }
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button size="icon" variant="ghost" aria-label="Delete" onClick={() => confirm(`Delete "${d.name}"?`) && del.mutate(d.id)}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit device" : "Add device"}</DialogTitle>
          </DialogHeader>
          {draft && (
            <form
              id="dev-form"
              className="grid grid-cols-2 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate(draft);
              }}
            >
              <div className="col-span-2">
                <Label htmlFor="dname">Name</Label>
                <Input id="dname" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div>
                <Label>Site</Label>
                <Select value={draft.siteId} onValueChange={(v) => setDraft({ ...draft, siteId: v })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {sites?.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Channels</Label>
                <Select value={String(draft.channelCount)} onValueChange={(v) => setDraft({ ...draft, channelCount: Number(v) as 16 | 24 })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="16">16 channels</SelectItem>
                    <SelectItem value="24">24 channels</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="dmodel">Model</Label>
                <Input id="dmodel" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="dserial">Serial no.</Label>
                <Input id="dserial" value={draft.serialNo} onChange={(e) => setDraft({ ...draft, serialNo: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="dslave">Modbus slave ID</Label>
                <Input id="dslave" type="number" min={1} max={247} value={draft.slaveId} onChange={(e) => setDraft({ ...draft, slaveId: Number(e.target.value) })} />
              </div>
              <div>
                <Label htmlFor="dint">Logger interval (s)</Label>
                <Input id="dint" type="number" min={1} max={3600} value={draft.intervalS} onChange={(e) => setDraft({ ...draft, intervalS: Number(e.target.value) })} />
              </div>
              <div className="col-span-2">
                <Label htmlFor="dnote">Notes (firmware, location on panel…)</Label>
                <Input id="dnote" value={draft.firmwareNote} onChange={(e) => setDraft({ ...draft, firmwareNote: e.target.value })} />
              </div>
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <Switch checked={draft.isActive} onCheckedChange={(v) => setDraft({ ...draft, isActive: v })} /> Active (inactive devices reject uploads and raise no alarms)
              </label>
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
            <Button type="submit" form="dev-form" disabled={save.isPending}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {keysFor && <KeysDialog device={keysFor} onClose={() => setKeysFor(null)} />}
    </AdminOnly>
  );
}
