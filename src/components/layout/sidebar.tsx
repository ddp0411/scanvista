"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  Building2,
  ClipboardList,
  Cpu,
  FileClock,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Mail,
  MapPin,
  PlayCircle,
  Users,
} from "lucide-react";
import { useCan } from "@/hooks/use-me";
import { useDevices } from "@/hooks/use-latest";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; admin?: boolean };

const MAIN: Item[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/alarms", label: "Alarms", icon: Bell },
  { href: "/runs", label: "Runs", icon: PlayCircle },
];
const SETTINGS: Item[] = [
  { href: "/settings/notifications", label: "Email alerts", icon: Mail },
  { href: "/settings/account", label: "My account", icon: KeyRound },
  { href: "/settings/devices", label: "Devices", icon: Cpu, admin: true },
  { href: "/settings/sites", label: "Sites", icon: MapPin, admin: true },
  { href: "/settings/users", label: "Users", icon: Users, admin: true },
  { href: "/settings/org", label: "Organisation", icon: Building2, admin: true },
  { href: "/settings/audit", label: "Audit log", icon: FileClock, admin: true },
];

function NavLink({ item, active, badge, onNavigate }: { item: Item; active: boolean; badge?: number; onNavigate?: () => void }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{item.label}</span>
      {badge ? (
        <span className="ml-auto rounded-full bg-alarm px-1.5 py-0.5 text-[11px] leading-none font-semibold text-white tabular">
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const isAdmin = useCan("admin");
  const { data: devices } = useDevices();
  const alarmCount = devices?.reduce((n, d) => n + d.activeAlarms, 0) ?? 0;
  const is = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

  return (
    <nav className="flex flex-col gap-5 p-3">
      <div className="flex flex-col gap-0.5">
        {MAIN.map((i) => (
          <NavLink key={i.href} item={i} active={is(i.href)} badge={i.href === "/alarms" ? alarmCount : undefined} onNavigate={onNavigate} />
        ))}
      </div>
      {devices?.length ? (
        <div className="flex flex-col gap-0.5">
          <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-sidebar-foreground/50 uppercase">Devices</div>
          {devices.map((d) => (
            <Link
              key={d.id}
              href={`/devices/${d.id}`}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                path.startsWith(`/devices/${d.id}`) && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
              )}
            >
              <span
                className={cn("size-2 shrink-0 rounded-full", d.online ? (d.activeAlarms ? "bg-alarm" : "bg-ok") : "bg-idle")}
                aria-label={d.online ? "online" : "offline"}
              />
              <Gauge className="size-4 shrink-0" />
              <span className="truncate">{d.name}</span>
            </Link>
          ))}
        </div>
      ) : null}
      <div className="flex flex-col gap-0.5">
        <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-sidebar-foreground/50 uppercase">Settings</div>
        {SETTINGS.filter((i) => !i.admin || isAdmin).map((i) => (
          <NavLink key={i.href} item={i} active={is(i.href)} onNavigate={onNavigate} />
        ))}
      </div>
      <div className="mt-auto px-2.5 text-[11px] text-sidebar-foreground/40">
        <Activity className="mr-1 inline size-3" /> Live every 5 s
        <ClipboardList className="hidden" />
      </div>
    </nav>
  );
}
