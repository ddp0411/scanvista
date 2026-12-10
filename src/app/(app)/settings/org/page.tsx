"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { AdminOnly } from "@/components/settings/admin-only";
import { TimeZoneSelect } from "@/components/settings/tz-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";

interface Org {
  name: string;
  timezone: string;
  logoDataUrl: string | null;
}

export default function OrgPage() {
  const { data } = useQuery({ queryKey: ["org"], queryFn: () => api<{ org: Org }>("/api/v1/settings/org").then((r) => r.org) });
  return (
    <AdminOnly>
      <PageHeader title="Organisation" />
      {data && <OrgForm initial={data} />}
    </AdminOnly>
  );
}

function OrgForm({ initial }: { initial: Org }) {
  const qc = useQueryClient();
  const [org, setOrg] = useState<Org>(initial);
  const save = useMutation({
    mutationFn: () => api("/api/v1/settings/org", { method: "PUT", json: org }),
    onSuccess: () => {
      toast.success("Saved. Reload the page to see the new name everywhere.");
      qc.invalidateQueries({ queryKey: ["org"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const onFile = (f: File | undefined) => {
    if (!f || !org) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return toast.error("Use a PNG or JPEG file");
    if (f.size > 250_000) return toast.error("Logo must be smaller than 250 KB");
    const r = new FileReader();
    r.onload = () => setOrg({ ...org, logoDataUrl: String(r.result) });
    r.readAsDataURL(f);
  };
  return (
    <>
      {(
        <Card className="max-w-xl">
          <CardContent className="flex flex-col gap-4">
            <div><Label htmlFor="oname">Name</Label><Input id="oname" value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} /></div>
            <div>
              <Label htmlFor="otz">Default time zone</Label>
              <TimeZoneSelect id="otz" value={org.timezone} onChange={(v) => setOrg({ ...org, timezone: v })} />
              <p className="mt-1 text-xs text-muted-foreground">Each site has its own time zone; this one is used where no site applies.</p>
            </div>
            <div>
              <Label htmlFor="ologo">Logo (shown on Excel exports)</Label>
              <div className="mt-1 flex items-center gap-3">
                {org.logoDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={org.logoDataUrl} alt="logo" className="h-10 max-w-40 rounded border bg-white object-contain p-1" />
                ) : (
                  <span className="text-sm text-muted-foreground">No logo</span>
                )}
                <Input id="ologo" type="file" accept="image/png,image/jpeg" className="max-w-60" onChange={(e) => onFile(e.target.files?.[0])} />
                {org.logoDataUrl && <Button variant="outline" size="sm" onClick={() => setOrg({ ...org, logoDataUrl: null })}>Remove</Button>}
              </div>
            </div>
            <Button className="self-start" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>
          </CardContent>
        </Card>
      )}
    </>
  );
}
