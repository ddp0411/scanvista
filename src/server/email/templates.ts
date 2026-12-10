/** Plain HTML email templates (inline styles, no external images or fonts). */

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, body: string, footer = "Sent by ScanVista") {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#1f2933">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #dde1e6;border-radius:8px">
<tr><td style="background:#1f2933;color:#fff;padding:14px 20px;font-size:16px;font-weight:600;border-radius:8px 8px 0 0">ScanVista · ${esc(title)}</td></tr>
<tr><td style="padding:20px;font-size:14px;line-height:1.5">${body}</td></tr>
<tr><td style="padding:12px 20px;font-size:12px;color:#6b7280;border-top:1px solid #eef0f2">${esc(footer)}</td></tr>
</table></td></tr></table></body></html>`;
}

export interface AlarmMailData {
  open: boolean;
  type: string;
  deviceName: string;
  siteName: string;
  channelLabel: string | null;
  value: number | null;
  limit: number | null;
  peak: number | null;
  faultCode: string | null;
  unit: string;
  startedAt: string; // formatted
  endedAt: string | null;
  duration: string | null;
  link: string;
}

export function alarmEmail(d: AlarmMailData) {
  const what =
    d.type === "OFFLINE"
      ? "Device offline"
      : d.type === "FAULT"
        ? `Sensor fault ${d.faultCode ?? ""}`.trim()
        : d.type === "HIGH"
          ? "High temperature"
          : "Low temperature";
  const subject = `${d.open ? "ALARM" : "CLEARED"}: ${what} - ${d.deviceName}${d.channelLabel ? " / " + d.channelLabel : ""}`;
  const colour = d.open ? "#c62828" : "#2e7d32";
  const rows: [string, string][] = [
    ["Device", `${d.deviceName} (${d.siteName})`],
    ...(d.channelLabel ? [["Channel", d.channelLabel] as [string, string]] : []),
    ...(d.value != null ? [["Value", `${d.value} ${d.unit}`] as [string, string]] : []),
    ...(d.limit != null ? [["Limit", `${d.limit} ${d.unit}`] as [string, string]] : []),
    ...(d.peak != null && !d.open ? [["Peak", `${d.peak} ${d.unit}`] as [string, string]] : []),
    ["Started", d.startedAt],
    ...(d.endedAt ? [["Cleared", d.endedAt] as [string, string]] : []),
    ...(d.duration ? [["Duration", d.duration] as [string, string]] : []),
  ];
  const body = `<p style="font-size:18px;font-weight:600;color:${colour};margin:0 0 12px">${esc(d.open ? "Alarm" : "Alarm cleared")}: ${esc(what)}</p>
<table cellpadding="6" style="border-collapse:collapse;font-size:14px">${rows
    .map(([k, v]) => `<tr><td style="color:#6b7280">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`)
    .join("")}</table>
<p style="margin-top:18px"><a href="${esc(d.link)}" style="background:#1f2933;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open in ScanVista</a></p>`;
  return { subject, html: layout(d.open ? "Alarm" : "Alarm cleared", body) };
}

export interface DailyReportRow {
  label: string;
  unit: string;
  min: string;
  avg: string;
  max: string;
  alarms: number;
}

export function dailyReportEmail(p: {
  deviceName: string;
  siteName: string;
  dateLabel: string;
  rows: DailyReportRow[];
  alarmCount: number;
  readingCount: number;
  link: string;
}) {
  const subject = `Daily report ${p.dateLabel} - ${p.deviceName}`;
  const table = `<table cellpadding="5" style="border-collapse:collapse;font-size:13px;width:100%">
<tr style="background:#eef0f2"><th align="left">Channel</th><th align="right">Min</th><th align="right">Avg</th><th align="right">Max</th><th align="right">Alarms</th></tr>
${p.rows
  .map(
    (r) =>
      `<tr style="border-bottom:1px solid #eef0f2"><td>${esc(r.label)}</td><td align="right">${esc(r.min)}</td><td align="right">${esc(r.avg)}</td><td align="right">${esc(r.max)}</td><td align="right">${r.alarms || ""}</td></tr>`,
  )
  .join("")}</table>`;
  const body = `<p style="margin:0 0 10px"><b>${esc(p.deviceName)}</b> (${esc(p.siteName)}) · ${esc(p.dateLabel)}</p>
<p style="margin:0 0 14px">Readings: <b>${p.readingCount.toLocaleString("en-IN")}</b> · Alarms started: <b>${p.alarmCount}</b></p>
${table}
<p style="margin-top:14px;color:#6b7280">The full data for the day is attached as an Excel file.</p>
<p><a href="${esc(p.link)}">Open in ScanVista</a></p>`;
  return { subject, html: layout("Daily report", body) };
}

export function resetPasswordEmail(name: string, url: string) {
  return {
    subject: "Reset your ScanVista password",
    html: layout(
      "Password reset",
      `<p>Hello ${esc(name)},</p><p>Click the button below to choose a new password. The link is valid for 1 hour.</p>
<p><a href="${esc(url)}" style="background:#1f2933;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Reset password</a></p>
<p style="color:#6b7280">If you did not ask for this, you can ignore this email.</p>`,
    ),
  };
}

export function welcomeEmail(name: string, email: string, link: string) {
  return {
    subject: "Your ScanVista account",
    html: layout(
      "Welcome",
      `<p>Hello ${esc(name)},</p><p>An account has been created for you on ScanVista.</p>
<p>Sign in with <b>${esc(email)}</b> at <a href="${esc(link)}">${esc(link)}</a>. Your administrator will give you the first password; please change it after signing in.</p>`,
    ),
  };
}

export function testEmail() {
  return {
    subject: "ScanVista test email",
    html: layout("Test", "<p>This is a test email from ScanVista. Your SMTP settings work.</p>"),
  };
}
