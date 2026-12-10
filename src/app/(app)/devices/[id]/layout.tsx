import { notFound } from "next/navigation";
import { DeviceTabs } from "@/components/devices/device-tabs";
import { isUuid } from "@/server/http";

export default async function DeviceLayout({ children, params }: LayoutProps<"/devices/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  return (
    <div>
      <DeviceTabs id={id} />
      {children}
    </div>
  );
}
