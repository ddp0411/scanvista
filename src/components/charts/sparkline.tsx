/** Tiny inline SVG line (no chart library needed for 24 tiles). */
export function Sparkline({
  values,
  className,
  high,
  low,
}: {
  values: (number | null)[];
  className?: string;
  high?: number | null;
  low?: number | null;
}) {
  const nums = values.filter((v): v is number => v != null);
  if (nums.length < 2) return <svg className={className} viewBox="0 0 100 24" aria-hidden />;
  let min = Math.min(...nums);
  let max = Math.max(...nums);
  if (max - min < 0.5) {
    min -= 0.25;
    max += 0.25;
  }
  const n = values.length;
  const x = (i: number) => (i / (n - 1)) * 100;
  const y = (v: number) => 22 - ((v - min) / (max - min)) * 20;
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v == null) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  const line = (lim: number | null | undefined) =>
    lim != null && lim >= min && lim <= max ? (
      <line x1="0" x2="100" y1={y(lim)} y2={y(lim)} className="stroke-alarm/50" strokeDasharray="2 2" strokeWidth="0.6" />
    ) : null;
  return (
    <svg className={className} viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden>
      {line(high)}
      {line(low)}
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
