"use client";
import { createContext, useContext } from "react";
import type { Me, Role } from "@/lib/types";

const MeContext = createContext<Me | null>(null);

export function MeProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  return <MeContext value={me}>{children}</MeContext>;
}

export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe outside MeProvider");
  return me;
}

const RANK: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };
export function useCan(min: Role): boolean {
  return RANK[useMe().role] >= RANK[min];
}
