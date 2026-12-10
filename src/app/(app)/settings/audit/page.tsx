"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/common/page-header";
import { AdminOnly } from "@/components/settings/admin-only";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { api, qs } from "@/lib/api";
import { formatDateTime } from "@/lib/time";

interface Entry {
  id: number;
  userEmail: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  at: string;
}

const ENTITIES = ["channels", "device", "device_key", "site", "user", "run", "alarm", "smtp_settings", "report_schedule", "organization"];

function Json({ v }: { v: unknown }) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  return <pre className="max-h-32 max-w-md overflow-auto text-[11px] leading-tight whitespace-pre-wrap">{JSON.stringify(v, null, 1)}</pre>;
}

export default function AuditPage() {
  const me = useMe();
  const [entity, setEntity] = useState("all");
  const [user, setUser] = useState("");
  const { data } = useQuery({
    queryKey: ["audit", entity, user],
    queryFn: () => api<{ entries: Entry[] }>(`/api/v1/audit${qs({ entity: entity === "all" ? undefined : entity, user })}`).then((r) => r.entries),
  });
  return (
    <AdminOnly>
      <PageHeader title="Audit log" sub="Who changed limits, names, users, keys and settings, and when." />
      <Card className="mb-3 flex flex-row flex-wrap gap-2 p-3">
        <Select value={entity} onValueChange={setEntity}>
          <SelectTrigger className="w-48" aria-label="What"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everything</SelectItem>
            {ENTITIES.map((e) => <SelectItem key={e} value={e}>{e}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input placeholder="Filter by user email" className="w-60" value={user} onChange={(e) => setUser(e.target.value)} />
      </Card>
      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Before</TableHead>
              <TableHead>After</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.map((e) => (
              <TableRow key={e.id} className="align-top">
                <TableCell className="text-xs whitespace-nowrap tabular">{formatDateTime(e.at, me.orgTz)}</TableCell>
                <TableCell className="text-xs">{e.userEmail}</TableCell>
                <TableCell className="text-xs"><b>{e.action}</b> {e.entity}</TableCell>
                <TableCell><Json v={e.before} /></TableCell>
                <TableCell><Json v={e.after} /></TableCell>
              </TableRow>
            ))}
            {data?.length === 0 && <TableRow><TableCell colSpan={5} className="text-muted-foreground">Nothing yet.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Card>
    </AdminOnly>
  );
}
