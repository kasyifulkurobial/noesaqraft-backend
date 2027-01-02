const DAY = 86_400_000;

export const addDays = (day: Date, days: number) => new Date(day.getTime() + days * DAY);

/** The day of the annual count in a year: 31 is the last day of a shorter month */
const annualIn = (year: number, annual: { month: number; day: number }) => new Date(Date.UTC(year, annual.month - 1, Math.min(annual.day, new Date(Date.UTC(year, annual.month, 0)).getUTCDate())));

/** When a location has to be counted next: its own frequency (a missed date stays until the count is made) or the annual count, whichever comes first. Days are UTC midnights. Null when there is neither. */
export function nextCountDate(own: Date | null, today: Date, annual: { month: number | null; day: number }): Date | null {
  if (!annual.month) return own;
  const rule = { month: annual.month, day: annual.day };
  const thisYear = annualIn(today.getUTCFullYear(), rule);
  const yearly = thisYear <= today ? annualIn(today.getUTCFullYear() + 1, rule) : thisYear;
  return own && own < yearly ? own : yearly;
}
