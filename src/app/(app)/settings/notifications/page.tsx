"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan, useMe } from "@/hooks/use-me";
import { useDevices } from "@/hooks/use-latest";
import { api } from "@/lib/api";
import type { DeviceListItem } from "@/lib/types";

interface Smtp {
  host: string;
  port: number;
  secure: boolean;
  username: string | null;
  fromAddress: string;
  hasPassword: boolean;
}

function MyAlerts() {
  const me = useMe();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["prefs"],
    queryFn: () => api<{ prefs: { alarmEmail: boolean; dailyReport: boolean } }>("/api/v1/me/notifications").then((r) => r.prefs),
  });
  const save = useMutation({
    mutationFn: (p: { alarmEmail: boolean; dailyReport: boolean }) => api("/api/v1/me/notifications", { method: "PUT", json: p }),
    onSuccess: () => {
      toast.success("Saved");
      qc.invalidateQueries({ queryKey: ["prefs"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">My email alerts</CardTitle>
        <CardDescription>Sent to {me.email}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {data && (
          <>
            <label className="flex items-center gap-3">
              <Switch checked={data.alarmEmail} onCheckedChange={(v) => save.mutate({ ...data, alarmEmail: v })} />
              Alarm emails (when an alarm starts and when it clears; the same alarm is not repeated within 15 minutes)
            </label>
            <label className="flex items-center gap-3">
              <Switch checked={data.dailyReport} onCheckedChange={(v) => save.mutate({ ...data, dailyReport: v })} />
              Daily report emails for every device that has a report schedule
            </label>
          </>
        )}
      </CardContent>
    </Card>
  );
}

type Queue = { queued: number; sent: number; failed: number; lastError: string | null };

function SmtpCard() {
  const { data } = useQuery({
    queryKey: ["smtp"],
    queryFn: () =>
      api<{ smtp: Smtp | null; queue: { queued: number; sent: number; failed: number; lastError: string | null } }>("/api/v1/settings/smtp"),
    refetchInterval: 15_000,
  });
  if (!data) return null;
  return <SmtpForm initial={data.smtp} queue={data.queue} />;
}

function SmtpForm({ initial, queue }: { initial: Smtp | null; queue: Queue }) {
  const me = useMe();
  const qc = useQueryClient();
  const [f, setF] = useState(() =>
    initial
      ? { host: initial.host, port: initial.port, secure: initial.secure, username: initial.username ?? "", password: "", fromAddress: initial.fromAddress }
      : { host: "", port: 587, secure: false, username: "", password: "", fromAddress: "" },
  );
  const [saved, setSaved] = useState(!!initial);
  const [testTo, setTestTo] = useState(me.email);
  const save = useMutation({
    mutationFn: () =>
      api("/api/v1/settings/smtp", {
        method: "PUT",
        json: { ...f, username: f.username || null, password: f.password === "" ? undefined : f.password },
      }),
    onSuccess: () => {
      toast.success("SMTP settings saved");
      setSaved(true);
      setF((x) => ({ ...x, password: "" }));
      qc.invalidateQueries({ queryKey: ["smtp"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const test = useMutation({
    mutationFn: () => api<{ sent: boolean; queued: boolean; error?: string }>("/api/v1/settings/smtp/test", { method: "POST", json: { to: testTo } }),
    onSuccess: (r) =>
      r.sent ? toast.success(`Test email sent to ${testTo}`) : toast.warning(`Could not send now (${r.error}). It is queued and will be retried.`),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Mail server (SMTP)</CardTitle>
        <CardDescription>
          For Gmail use smtp.gmail.com, port 465, secure on, and an app password. When the laptop has no internet, emails wait in a queue and go
          out when it is back.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div><Label htmlFor="host">Host</Label><Input id="host" required value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="smtp.gmail.com" /></div>
          <div className="flex items-end gap-3">
            <div className="w-24"><Label htmlFor="port">Port</Label><Input id="port" type="number" required value={f.port} onChange={(e) => setF({ ...f, port: Number(e.target.value) })} /></div>
            <label className="flex items-center gap-2 pb-1.5 text-sm"><Switch checked={f.secure} onCheckedChange={(v) => setF({ ...f, secure: v })} /> Secure (TLS, port 465)</label>
          </div>
          <div><Label htmlFor="user">Username</Label><Input id="user" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
          <div>
            <Label htmlFor="pass">Password</Label>
            <Input id="pass" type="password" autoComplete="new-password" value={f.password} placeholder={initial?.hasPassword || saved ? "(unchanged)" : ""} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </div>
          <div className="sm:col-span-2"><Label htmlFor="from">From address</Label><Input id="from" required value={f.fromAddress} onChange={(e) => setF({ ...f, fromAddress: e.target.value })} placeholder="ScanVista <alerts@company.com>" /></div>
          <Button type="submit" className="self-start" disabled={save.isPending}>Save</Button>
        </form>
        <div className="mt-5 flex flex-wrap items-end gap-2 border-t pt-4">
          <div><Label htmlFor="testto" className="text-xs">Send a test email to</Label><Input id="testto" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} className="w-64" /></div>
          <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending || !saved}><Mail className="size-4" /> Send test</Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground" data-testid="mail-queue">
          Outbox: {queue.queued} queued · {queue.sent} sent · {queue.failed} failed
          {queue.lastError ? <span className="text-alarm"> · last error: {queue.lastError}</span> : null}
        </p>
      </CardContent>
    </Card>
  );
}

type Schedule = { timeLocal: string; recipients: string[]; enabled: boolean; lastSentOn: string | null };

function ReportRow({ d }: { d: DeviceListItem }) {
  const { data } = useQuery({
    queryKey: ["report", d.id],
    queryFn: () =>
      api<{ schedule: { timeLocal: string; recipients: string[]; enabled: boolean; lastSentOn: string | null } }>(`/api/v1/devices/${d.id}/report-schedule`).then((r) => r.schedule),
  });
  if (!data) return null;
  return <ReportForm d={d} data={data} />;
}

function ReportForm({ d, data }: { d: DeviceListItem; data: Schedule }) {
  const qc = useQueryClient();
  const [s, setS] = useState(() => ({ timeLocal: data.timeLocal, recipients: data.recipients.join(", "), enabled: data.enabled }));
  const body = () => ({
    timeLocal: s.timeLocal,
    enabled: s.enabled,
    recipients: s.recipients.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean),
  });
  const save = useMutation({
    mutationFn: () => api(`/api/v1/devices/${d.id}/report-schedule`, { method: "PUT", json: body() }),
    onSuccess: () => {
      toast.success(`Report schedule saved for ${d.name}`);
      qc.invalidateQueries({ queryKey: ["report", d.id] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const send = useMutation({
    mutationFn: async () => {
      await api(`/api/v1/devices/${d.id}/report-schedule`, { method: "PUT", json: body() });
      return api<{ date: string; recipients: number }>(`/api/v1/devices/${d.id}/report-schedule/send`, { method: "POST", json: {} });
    },
    onSuccess: (r) => toast.success(`Report for ${r.date} queued to ${r.recipients} recipient(s)`),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <div className="flex flex-wrap items-end gap-3 border-b py-3 last:border-0">
      <div className="w-40 font-medium">{d.name}<div className="text-xs font-normal text-muted-foreground">{d.siteName}</div></div>
      <label className="flex items-center gap-2 pb-1.5 text-sm"><Switch checked={s.enabled} onCheckedChange={(v) => setS({ ...s, enabled: v })} /> Daily</label>
      <div><Label className="text-xs">Time ({d.timezone})</Label><Input type="time" value={s.timeLocal} onChange={(e) => setS({ ...s, timeLocal: e.target.value })} className="w-28" /></div>
      <div className="min-w-64 flex-1"><Label className="text-xs">Extra recipients (comma separated)</Label><Input value={s.recipients} onChange={(e) => setS({ ...s, recipients: e.target.value })} placeholder="plant.head@company.com" /></div>
      <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>
      <Button size="sm" variant="outline" onClick={() => send.mutate()} disabled={send.isPending}><Send className="size-4" /> Send yesterday&apos;s now</Button>
      {data.lastSentOn && <span className="pb-1.5 text-xs text-muted-foreground">last: {data.lastSentOn}</span>}
    </div>
  );
}

function Reports() {
  const { data: devices } = useDevices();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Daily report</CardTitle>
        <CardDescription>Yesterday&apos;s min / avg / max per channel and the alarm count, with the day&apos;s data as an Excel attachment.</CardDescription>
      </CardHeader>
      <CardContent>
        {devices?.map((d) => <ReportRow key={d.id} d={d} />)}
      </CardContent>
    </Card>
  );
}

export default function NotificationsPage() {
  const isAdmin = useCan("admin");
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Email alerts" />
      <MyAlerts />
      {isAdmin && <SmtpCard />}
      {isAdmin && <Reports />}
    </div>
  );
}
