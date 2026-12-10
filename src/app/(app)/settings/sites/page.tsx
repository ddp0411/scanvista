"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { AdminOnly } from "@/components/settings/admin-only";
import { TimeZoneSelect } from "@/components/settings/tz-select";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import type { Site } from "@/lib/types";

type Draft = { id?: string; name: string; location: string; timezone: string };

export default function SitesPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["sites"], queryFn: () => api<{ sites: Site[] }>("/api/v1/sites").then((r) => r.sites) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useMutation({
    mutationFn: (d: Draft) =>
      d.id
        ? api(`/api/v1/sites/${d.id}`, { method: "PATCH", json: { name: d.name, location: d.location || null, timezone: d.timezone } })
        : api("/api/v1/sites", { method: "POST", json: { name: d.name, location: d.location || null, timezone: d.timezone } }),
    onSuccess: () => {
      toast.success("Site saved");
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["sites"] });
      qc.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/api/v1/sites/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Site deleted");
      qc.invalidateQueries({ queryKey: ["sites"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <AdminOnly>
      <PageHeader title="Sites" sub="A site is a plant or building. Each site has its own time zone.">
        <Button onClick={() => setDraft({ name: "", location: "", timezone: "Asia/Kolkata" })}>
          <Plus className="size-4" /> Add site
        </Button>
      </PageHeader>
      <Card className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Location</TableHead>
              <TableHead>Time zone</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.map((s) => (
              <TableRow key={s.id}>
                <TableCell className="font-medium">{s.name}</TableCell>
                <TableCell>{s.location}</TableCell>
                <TableCell>{s.timezone}</TableCell>
                <TableCell className="text-right">
                  <Button size="icon" variant="ghost" aria-label="Edit" onClick={() => setDraft({ id: s.id, name: s.name, location: s.location ?? "", timezone: s.timezone })}>
                    <Pencil className="size-4" />
                  </Button>
                  <Button size="icon" variant="ghost" aria-label="Delete" onClick={() => confirm(`Delete site "${s.name}"?`) && del.mutate(s.id)}>
                    <Trash2 className="size-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit site" : "Add site"}</DialogTitle>
          </DialogHeader>
          {draft && (
            <form
              id="site-form"
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate(draft);
              }}
            >
              <div>
                <Label htmlFor="sname">Name</Label>
                <Input id="sname" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="sloc">Location</Label>
                <Input id="sloc" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="stz">Time zone</Label>
                <TimeZoneSelect id="stz" value={draft.timezone} onChange={(v) => setDraft({ ...draft, timezone: v })} />
              </div>
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
            <Button type="submit" form="site-form" disabled={save.isPending}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminOnly>
  );
}
