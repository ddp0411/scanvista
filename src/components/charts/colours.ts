export const PALETTE = [
  "#2563eb", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#0891b2", "#db2777", "#65a30d",
  "#ea580c", "#4f46e5", "#0d9488", "#be123c", "#9333ea", "#0284c7", "#ca8a04", "#15803d",
  "#c2410c", "#6d28d9", "#0e7490", "#a21caf", "#4d7c0f", "#b91c1c", "#1d4ed8", "#047857",
];

export function colourFor(ch: number) {
  return PALETTE[(ch - 1) % PALETTE.length];
}
