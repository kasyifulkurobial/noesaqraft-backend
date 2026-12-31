import type { CalendarHolidayType } from '@nusa-erp/core-manifest';

export interface LiveHolidayEntry {
  date: string; // YYYY-MM-DD
  name: string;
  holidayType: CalendarHolidayType;
  notes: string;
}

export interface HolidayFeedConfig {
  dayoffUrl?: string | null;
  googleIcsUrl?: string | null;
  nagerUrl?: string | null;
}

const GOOGLE_ICS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let cachedGoogleIcs: { url: string; text: string; fetchedAt: number } | null = null;

/** Resolves a configured feed URL template (substituting `{year}`) and validates its scheme. */
export function resolveHolidayFeedUrl(template: string | null | undefined, year?: number): string | null {
  const trimmed = template?.trim();
  if (!trimmed) return null;
  const resolved = year !== undefined ? trimmed.replace(/\{year\}/g, String(year)) : trimmed;
  try {
    const parsed = new URL(resolved);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Normalizes dates like '2026-01-1' or '2026-01-01T00:00:00Z' to 'YYYY-MM-DD'. */
export function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function unescapeIcsText(val: string): string {
  return val.replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\').trim();
}

export function parseDayoffApiHolidays(raw: unknown, year: number): LiveHolidayEntry[] {
  if (!Array.isArray(raw)) return [];
  const prefix = `${year}-`;
  const out: LiveHolidayEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const date = normalizeIsoDate(rec.tanggal);
    const name = typeof rec.keterangan === 'string' ? rec.keterangan.trim() : '';
    if (!date || !date.startsWith(prefix) || !name) continue;
    out.push({
      date,
      name: name.slice(0, 180),
      holidayType: rec.is_cuti === true ? 'COLLECTIVE_LEAVE' : 'NATIONAL',
      notes: 'DayoffAPI (SKB 3 Menteri)',
    });
  }
  return out;
}

export function parseGoogleIcsHolidays(icsText: string, years: Set<number>): LiveHolidayEntry[] {
  if (!icsText) return [];
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const out: LiveHolidayEntry[] = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const dt = block.match(/DTSTART[^:]*:(\d{4})(\d{2})(\d{2})/);
    const rawSum = block.match(/SUMMARY:(.*)/)?.[1];
    const rawDesc = block.match(/DESCRIPTION:(.*)/)?.[1] ?? '';
    if (!dt || !rawSum) continue;
    const yearNum = Number(dt[1]);
    if (!years.has(yearNum)) continue;
    const desc = unescapeIcsText(rawDesc);
    // Keep only official national holidays / cuti bersama; skip unofficial 'Perayaan' observances
    if (!/hari libur nasional/i.test(desc)) continue;
    const name = unescapeIcsText(rawSum).slice(0, 180);
    if (!name) continue;
    const date = `${dt[1]}-${dt[2]}-${dt[3]}`;
    const isCuti = /cuti bersama|joint holiday/i.test(name);
    out.push({
      date,
      name,
      holidayType: isCuti ? 'COLLECTIVE_LEAVE' : 'NATIONAL',
      notes: 'Google Calendar (id.indonesian)',
    });
  }
  return out;
}

export function parseNagerDateHolidays(raw: unknown, year: number): LiveHolidayEntry[] {
  if (!Array.isArray(raw)) return [];
  const prefix = `${year}-`;
  const out: LiveHolidayEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const date = normalizeIsoDate(rec.date);
    const name = String(rec.localName || rec.name || '').trim();
    if (!date || !date.startsWith(prefix) || !name) continue;
    out.push({
      date,
      name: name.slice(0, 180),
      holidayType: 'NATIONAL',
      notes: 'Nager.Date PublicHolidays API',
    });
  }
  return out;
}

export function mergeHolidayFeeds(...layers: LiveHolidayEntry[][]): LiveHolidayEntry[] {
  const byDate = new Map<string, LiveHolidayEntry>();
  for (const layer of layers) {
    for (const entry of layer) {
      if (!byDate.has(entry.date)) {
        byDate.set(entry.date, entry);
      }
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchGoogleIcsCached(icsUrlTemplate: string | null | undefined): Promise<string | null> {
  const validUrl = resolveHolidayFeedUrl(icsUrlTemplate);
  if (!validUrl) return null;
  const now = Date.now();
  if (cachedGoogleIcs && cachedGoogleIcs.url === validUrl && now - cachedGoogleIcs.fetchedAt < GOOGLE_ICS_CACHE_TTL_MS) {
    return cachedGoogleIcs.text;
  }
  try {
    const res = await fetch(validUrl, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.includes('BEGIN:VCALENDAR')) return null;
    cachedGoogleIcs = { url: validUrl, text, fetchedAt: now };
    return text;
  } catch {
    return null;
  }
}

export async function fetchLiveIndonesiaHolidays(
  years: number[],
  feeds?: HolidayFeedConfig,
): Promise<{
  holidays: LiveHolidayEntry[];
  sourcesSucceeded: string[];
}> {
  const uniqueYears = Array.from(new Set(years.filter((y) => Number.isInteger(y) && y >= 2000 && y <= 2100)));
  if (uniqueYears.length === 0) return { holidays: [], sourcesSucceeded: [] };

  const dayoffTemplate = feeds?.dayoffUrl ?? process.env.HOLIDAY_FEED_DAYOFF_URL;
  const googleIcsTemplate = feeds?.googleIcsUrl ?? process.env.HOLIDAY_FEED_GOOGLE_ICS_URL;
  const nagerTemplate = feeds?.nagerUrl ?? process.env.HOLIDAY_FEED_NAGER_URL;

  const yearSet = new Set(uniqueYears);
  const sources = new Set<string>();

  const [googleIcsText, dayoffPerYear, nagerPerYear] = await Promise.all([
    fetchGoogleIcsCached(googleIcsTemplate),
    Promise.all(
      uniqueYears.map(async (yr) => {
        const url = resolveHolidayFeedUrl(dayoffTemplate, yr);
        if (!url) return [];
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
          if (!res.ok) return [];
          const entries = parseDayoffApiHolidays(await res.json(), yr);
          if (entries.length > 0) sources.add('DayoffAPI');
          return entries;
        } catch {
          return [];
        }
      }),
    ),
    Promise.all(
      uniqueYears.map(async (yr) => {
        const url = resolveHolidayFeedUrl(nagerTemplate, yr);
        if (!url) return [];
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
          if (!res.ok) return [];
          const entries = parseNagerDateHolidays(await res.json(), yr);
          if (entries.length > 0) sources.add('Nager.Date');
          return entries;
        } catch {
          return [];
        }
      }),
    ),
  ]);

  const googleEntries = googleIcsText ? parseGoogleIcsHolidays(googleIcsText, yearSet) : [];
  if (googleEntries.length > 0) sources.add('Google Calendar ID');

  // Priority: SKB DayoffAPI -> Official Google Calendar ID -> Nager.Date
  const merged = mergeHolidayFeeds(dayoffPerYear.flat(), googleEntries, nagerPerYear.flat());
  return { holidays: merged, sourcesSucceeded: Array.from(sources) };
}
