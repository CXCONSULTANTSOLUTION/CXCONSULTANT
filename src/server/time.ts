export const BUSINESS_TZ = 'Asia/Kuala_Lumpur';

/** YYYY-MM-DD in Kuala Lumpur. */
export function todayKL(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function monthOf(dateStr: string): string {
  return dateStr.slice(0, 7);
}
