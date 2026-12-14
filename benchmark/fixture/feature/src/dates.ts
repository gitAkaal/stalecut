export function formatLongDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

export function formatShortDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit" });
}
