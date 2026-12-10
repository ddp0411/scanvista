/** Client-side shapes of API responses (dates arrive as ISO strings). */
export type Role = "viewer" | "operator" | "admin";

export interface Me {
  userId: string;
  email: string;
  name: string;
  orgId: string;
  orgName: string;
  orgTz: string;
  role: Role;
}

export interface DeviceListItem {
  id: string;
  name: string;
  model: string;
  siteId: string;
  siteName: string;
  timezone: string;
  channelCount: number;
  intervalS: number;
  isActive: boolean;
  serialNo: string | null;
  slaveId: number;
  firmwareNote: string | null;
  loggerVersion: string | null;
  loggerHostname: string | null;
  lastIp: string | null;
  lastSeenAt: string | null;
  lastReadingAt: string | null;
  online: boolean;
  activeAlarms: number;
  offlineAlarm: boolean;
  enabledChannels: number;
  faults: number;
  min: number | null;
  max: number | null;
  ambient: number | null;
  activeRun: { id: string; name: string; startedAt: string } | null;
}

export interface ChannelCfg {
  chNo: number;
  name: string;
  unit: string;
  decimals: number;
  enabled: boolean;
  lowLimit: number | null;
  highLimit: number | null;
  hysteresis: number;
}

export interface AlarmRow {
  id: string;
  deviceId: string;
  chNo: number | null;
  type: "HIGH" | "LOW" | "FAULT" | "OFFLINE";
  startedAt: string;
  endedAt: string | null;
  peakValue: number | null;
  lastValue: number | null;
  limitValue: number | null;
  faultCode: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  note: string | null;
}

export interface DeviceLatest {
  serverTime: string;
  device: {
    id: string;
    name: string;
    model: string;
    channelCount: number;
    intervalS: number;
    lastSeenAt: string | null;
    lastReadingAt: string | null;
    online: boolean;
    siteName: string;
    timezone: string;
  };
  channels: ChannelCfg[];
  reading: { ts: string; ambient: number | null; vals: (number | null)[]; status: number[] } | null;
  alarms: AlarmRow[];
  spark: { ts: number[]; vals: (number | null)[][] };
  activeRun: { id: string; name: string; startedAt: string } | null;
}

export interface SeriesResult {
  bucket: string;
  from: string;
  to: string;
  ts: number[];
  ambient: (number | null)[];
  channels: { ch: number; avg: (number | null)[]; min: (number | null)[] | null; max: (number | null)[] | null; status: (number | null)[] | null }[];
  stats: { ch: number; min: number | null; avg: number | null; max: number | null; count: number }[];
}

export interface AlarmListRow extends AlarmRow {
  deviceName: string;
  siteName: string;
  timezone: string;
  chName: string | null;
  unit: string | null;
}

export interface RunRow {
  id: string;
  name: string;
  notes: string | null;
  startedAt: string;
  endedAt: string | null;
  deviceId: string;
  deviceName: string;
  startedBy: string | null;
  endedBy: string | null;
}

export interface Site {
  id: string;
  name: string;
  location: string | null;
  timezone: string;
}
