/** Office-hours arithmetic in Kuala Lumpur (UTC+8, no daylight saving). */
export interface OfficeHours {
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  start: string; // "09:00"
  end: string; // "18:00"
}

const KL_OFFSET_MS = 8 * 3600_000;
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Hours between two moments that fall inside office hours. */
export function officeHoursBetween(from: Date, to: Date, oh: OfficeHours): number {
  if (to <= from) return 0;
  const s = minutes(oh.start);
  const e = minutes(oh.end);
  if (e <= s) return 0;
  let total = 0;
  // walk KL calendar days
  const klFrom = new Date(from.getTime() + KL_OFFSET_MS);
  let day = Date.UTC(klFrom.getUTCFullYear(), klFrom.getUTCMonth(), klFrom.getUTCDate());
  const end = to.getTime() + KL_OFFSET_MS;
  for (let i = 0; i < 400 && day < end; i++, day += 86_400_000) {
    const dow = new Date(day).getUTCDay();
    if (!oh.days.includes(dow)) continue;
    const a = Math.max(day + s * 60_000, from.getTime() + KL_OFFSET_MS);
    const b = Math.min(day + e * 60_000, end);
    if (b > a) total += b - a;
  }
  return total / 3600_000;
}
