"use client";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMe } from "@/hooks/use-me";
import { authClient } from "@/lib/auth-client";

export default function AccountPage() {
  const me = useMe();
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw !== pw2) return toast.error("The new passwords do not match");
    setBusy(true);
    const { error } = await authClient.changePassword({ currentPassword: cur, newPassword: pw, revokeOtherSessions: true });
    setBusy(false);
    if (error) return toast.error(error.message ?? "Could not change the password");
    toast.success("Password changed");
    setCur("");
    setPw("");
    setPw2("");
  }
  return (
    <div>
      <PageHeader title="My account" sub={`${me.name} · ${me.email} · ${me.role}`} />
      <Card className="max-w-md">
        <CardHeader><CardTitle className="text-base">Change password</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div><Label htmlFor="cur">Current password</Label><Input id="cur" type="password" required autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></div>
            <div><Label htmlFor="npw">New password (min. 8)</Label><Input id="npw" type="password" minLength={8} required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
            <div><Label htmlFor="npw2">Repeat new password</Label><Input id="npw2" type="password" minLength={8} required autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></div>
            <Button type="submit" disabled={busy} className="self-start">Change password</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
