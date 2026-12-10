"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { AdminOnly } from "@/components/settings/admin-only";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/time";
import type { Role } from "@/lib/types";

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  disabledAt: string | null;
  createdAt: string;
}

const ROLE_HELP: Record<Role, string> = {
  viewer: "sees dashboards, trends, alarms; downloads data",
  operator: "viewer + acknowledges alarms, starts/stops runs",
  admin: "everything, incl. settings, users and keys",
};

function genPassword() {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const b = new Uint32Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => a[x % a.length]).join("");
}

export default function UsersPage() {
  const me = useMe();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: UserRow[] }>("/api/v1/users").then((r) => r.users) });
  const [draft, setDraft] = useState<{ name: string; email: string; role: Role; password: string } | null>(null);
  const [pwFor, setPwFor] = useState<{ user: UserRow; password: string } | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["users"] });

  const create = useMutation({
    mutationFn: () => api("/api/v1/users", { method: "POST", json: draft }),
    onSuccess: () => {
      toast.success(`User created. Give them the password: ${draft?.password}`, { duration: 15000 });
      setDraft(null);
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/api/v1/users", { method: "PATCH", json: body }),
    onSuccess: () => {
      toast.success("Saved");
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <AdminOnly>
      <PageHeader title="Users" sub="Viewer, Operator or Admin">
        <Button onClick={() => setDraft({ name: "", email: "", role: "viewer", password: genPassword() })}>
          <Plus className="size-4" /> Add user
        </Button>
      </PageHeader>
      <Card className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Active</TableHead>
              <TableHead>Since</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.map((u) => (
              <TableRow key={u.id} className={u.disabledAt ? "opacity-60" : ""}>
                <TableCell className="font-medium">{u.name}{u.id === me.userId ? " (you)" : ""}</TableCell>
                <TableCell>{u.email}</TableCell>
                <TableCell>
                  <Select value={u.role} disabled={u.id === me.userId} onValueChange={(v) => patch.mutate({ userId: u.id, role: v })}>
                    <SelectTrigger className="w-32" aria-label="Role"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="viewer">Viewer</SelectItem>
                      <SelectItem value="operator">Operator</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Switch
                    checked={!u.disabledAt}
                    disabled={u.id === me.userId}
                    onCheckedChange={(v) => patch.mutate({ userId: u.id, disabled: !v })}
                    aria-label="Active"
                  />
                </TableCell>
                <TableCell className="text-xs tabular">{formatDate(u.createdAt, me.orgTz)}</TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" onClick={() => setPwFor({ user: u, password: genPassword() })}>
                    <KeyRound className="size-4" /> Set password
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <ul className="mt-3 text-xs text-muted-foreground">
        {(Object.keys(ROLE_HELP) as Role[]).map((r) => (
          <li key={r}><b className="capitalize">{r}</b>: {ROLE_HELP[r]}</li>
        ))}
      </ul>

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add user</DialogTitle>
            <DialogDescription>Give the user this first password; they can change it under My account.</DialogDescription>
          </DialogHeader>
          {draft && (
            <form id="user-form" className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
              <div><Label htmlFor="uname">Name</Label><Input id="uname" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
              <div><Label htmlFor="uemail">Email</Label><Input id="uemail" type="email" required value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></div>
              <div>
                <Label>Role</Label>
                <Select value={draft.role} onValueChange={(v) => setDraft({ ...draft, role: v as Role })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="viewer">Viewer</SelectItem>
                    <SelectItem value="operator">Operator</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div><Label htmlFor="upw">First password</Label><Input id="upw" required minLength={8} value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} className="font-mono" /></div>
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
            <Button type="submit" form="user-form" disabled={create.isPending}>Create</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!pwFor} onOpenChange={(o) => !o && setPwFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Set password for {pwFor?.user.name}</DialogTitle>
            <DialogDescription>The user is signed out everywhere and must use the new password.</DialogDescription>
          </DialogHeader>
          {pwFor && <Input value={pwFor.password} minLength={8} onChange={(e) => setPwFor({ ...pwFor, password: e.target.value })} className="font-mono" />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPwFor(null)}>Cancel</Button>
            <Button
              onClick={() => {
                if (!pwFor) return;
                patch.mutate({ userId: pwFor.user.id, password: pwFor.password });
                toast.info(`New password: ${pwFor.password}`, { duration: 15000 });
                setPwFor(null);
              }}
            >
              Save password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminOnly>
  );
}
