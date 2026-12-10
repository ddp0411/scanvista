import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { getCtx } from "@/server/authz";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  return <AppShell me={ctx}>{children}</AppShell>;
}
