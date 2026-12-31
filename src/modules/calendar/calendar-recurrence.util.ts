import type {
  CalendarByDay,
  CalendarRecurrenceEndType,
  CalendarRecurrenceMonthBy,
  CalendarRruleType,
  CalendarWeekday,
} from '@nusa-erp/core-manifest';

export const MAX_RECURRENT_EVENTS = 120;

export interface RecurrenceRuleSpec {
  rruleType: CalendarRruleType;
  endType: CalendarRecurrenceEndType;
  interval: number;
  count: number;
  mon: boolean;
  tue: boolean;
  wed: boolean;
  thu: boolean;
  fri: boolean;
  sat: boolean;
  sun: boolean;
  monthBy: CalendarRecurrenceMonthBy;
  day: number;
  weekday: CalendarWeekday | null;
  byday: CalendarByDay | null;
  until: Date | null;
  eventTz: string;
}

const WEEKDAY_TO_JS: Record<CalendarWeekday, number> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6,
};

const JS_TO_WEEKDAY: CalendarWeekday[] = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const WEEKDAY_RFC: Record<CalendarWeekday, string> = {
  MON: 'MO',
  TUE: 'TU',
  WED: 'WE',
  THU: 'TH',
  FRI: 'FR',
  SAT: 'SA',
  SUN: 'SU',
};

const WEEKDAY_LABEL: Record<CalendarWeekday, string> = {
  MON: 'Monday',
  TUE: 'Tuesday',
  WED: 'Wednesday',
  THU: 'Thursday',
  FRI: 'Friday',
  SAT: 'Saturday',
  SUN: 'Sunday',
};

const BYDAY_LABEL: Record<CalendarByDay, string> = {
  '1': 'First',
  '2': 'Second',
  '3': 'Third',
  '4': 'Fourth',
  '-1': 'Last',
};

export function selectedWeekdays(spec: Pick<RecurrenceRuleSpec, 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'>): CalendarWeekday[] {
  const days: CalendarWeekday[] = [];
  if (spec.mon) days.push('MON');
  if (spec.tue) days.push('TUE');
  if (spec.wed) days.push('WED');
  if (spec.thu) days.push('THU');
  if (spec.fri) days.push('FRI');
  if (spec.sat) days.push('SAT');
  if (spec.sun) days.push('SUN');
  return days;
}

export function normalizeRecurrenceSpec(
  start: Date,
  input: Partial<Omit<RecurrenceRuleSpec, 'until'> & { until?: string | Date | null }>,
): RecurrenceRuleSpec {
  const rruleType: CalendarRruleType = input.rruleType ?? 'WEEKLY';
  const endType: CalendarRecurrenceEndType = input.endType ?? 'COUNT';
  const interval = Math.max(1, Number(input.interval ?? 1) || 1);
  const count = Math.min(MAX_RECURRENT_EVENTS, Math.max(1, Number(input.count ?? 5) || 5));

  const startJsDay = start.getUTCDay();
  const defaultWeekday = JS_TO_WEEKDAY[startJsDay] ?? 'MON';
  let mon = Boolean(input.mon);
  let tue = Boolean(input.tue);
  let wed = Boolean(input.wed);
  let thu = Boolean(input.thu);
  let fri = Boolean(input.fri);
  let sat = Boolean(input.sat);
  let sun = Boolean(input.sun);

  if (rruleType === 'WEEKLY' && !mon && !tue && !wed && !thu && !fri && !sat && !sun) {
    if (defaultWeekday === 'MON') mon = true;
    else if (defaultWeekday === 'TUE') tue = true;
    else if (defaultWeekday === 'WED') wed = true;
    else if (defaultWeekday === 'THU') thu = true;
    else if (defaultWeekday === 'FRI') fri = true;
    else if (defaultWeekday === 'SAT') sat = true;
    else sun = true;
  }

  const dom = start.getUTCDate();
  const nth = Math.ceil(dom / 7);
  const defaultByDay: CalendarByDay = nth >= 4 ? '-1' : (String(nth) as CalendarByDay);

  return {
    rruleType,
    endType,
    interval,
    count,
    mon,
    tue,
    wed,
    thu,
    fri,
    sat,
    sun,
    monthBy: input.monthBy ?? 'DATE',
    day: Math.min(31, Math.max(1, Number(input.day ?? dom) || dom)),
    weekday: input.weekday ?? defaultWeekday,
    byday: input.byday ?? defaultByDay,
    until: input.until ? new Date(input.until) : null,
    eventTz: input.eventTz || 'Asia/Jakarta',
  };
}

export function buildRruleString(spec: RecurrenceRuleSpec): string {
  const parts = [`FREQ=${spec.rruleType}`, `INTERVAL=${spec.interval}`];
  if (spec.rruleType === 'WEEKLY') {
    const wds = selectedWeekdays(spec).map((d) => WEEKDAY_RFC[d]);
    if (wds.length > 0) parts.push(`BYDAY=${wds.join(',')}`);
  } else if (spec.rruleType === 'MONTHLY') {
    if (spec.monthBy === 'DAY' && spec.weekday && spec.byday) {
      parts.push(`BYDAY=${spec.byday}${WEEKDAY_RFC[spec.weekday]}`);
    } else {
      parts.push(`BYMONTHDAY=${spec.day}`);
    }
  }
  if (spec.endType === 'COUNT') {
    parts.push(`COUNT=${spec.count}`);
  } else if (spec.endType === 'END_DATE' && spec.until) {
    const y = spec.until.getUTCFullYear();
    const m = String(spec.until.getUTCMonth() + 1).padStart(2, '0');
    const d = String(spec.until.getUTCDate()).padStart(2, '0');
    parts.push(`UNTIL=${y}${m}${d}T235959Z`);
  }
  return parts.join(';');
}

export function buildRecurrenceName(spec: RecurrenceRuleSpec): string {
  const unit =
    spec.rruleType === 'DAILY'
      ? 'Days'
      : spec.rruleType === 'WEEKLY'
        ? 'Weeks'
        : spec.rruleType === 'MONTHLY'
          ? 'Months'
          : 'Years';

  let detail = '';
  if (spec.rruleType === 'WEEKLY') {
    const wds = selectedWeekdays(spec).map((d) => WEEKDAY_LABEL[d]);
    if (wds.length > 0) detail = ` on ${wds.join(', ')}`;
  } else if (spec.rruleType === 'MONTHLY') {
    if (spec.monthBy === 'DAY' && spec.weekday && spec.byday) {
      detail = ` on the ${BYDAY_LABEL[spec.byday]} ${WEEKDAY_LABEL[spec.weekday]}`;
    } else {
      detail = ` on day ${spec.day}`;
    }
  }

  let endSuffix = '';
  if (spec.endType === 'COUNT') {
    endSuffix = ` for ${spec.count} events`;
  } else if (spec.endType === 'END_DATE' && spec.until) {
    endSuffix = ` until ${spec.until.toISOString().slice(0, 10)}`;
  }

  return `Every ${spec.interval} ${unit}${detail}${endSuffix}`;
}

function nthWeekdayInUtcMonth(year: number, monthIndex: number, targetJsDay: number, byday: CalendarByDay): number {
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  if (byday === '-1') {
    for (let d = daysInMonth; d >= 1; d--) {
      if (new Date(Date.UTC(year, monthIndex, d)).getUTCDay() === targetJsDay) return d;
    }
  }
  const n = Number(byday);
  let seen = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(Date.UTC(year, monthIndex, d)).getUTCDay() === targetJsDay) {
      seen += 1;
      if (seen === n) return d;
    }
  }
  return daysInMonth;
}

/**
 * Generates occurrence timestamps preserving time-of-day from `baseStart`.
 * Hard-capped at MAX_RECURRENT_EVENTS so `FOREVER` rules remain bounded and deterministic.
 */
export function expandOccurrenceStarts(baseStart: Date, spec: RecurrenceRuleSpec): Date[] {
  const maxEvents = spec.endType === 'COUNT' ? Math.min(spec.count, MAX_RECURRENT_EVENTS) : MAX_RECURRENT_EVENTS;
  const untilEndMs =
    spec.endType === 'END_DATE' && spec.until
      ? Date.UTC(spec.until.getUTCFullYear(), spec.until.getUTCMonth(), spec.until.getUTCDate(), 23, 59, 59, 999)
      : Number.POSITIVE_INFINITY;

  const hh = baseStart.getUTCHours();
  const mm = baseStart.getUTCMinutes();
  const ss = baseStart.getUTCSeconds();
  const ms = baseStart.getUTCMilliseconds();

  const results: Date[] = [];

  const withinLimit = (d: Date) => results.length < maxEvents && d.getTime() <= untilEndMs;

  if (spec.rruleType === 'DAILY') {
    for (let step = 0; results.length < maxEvents; step++) {
      const candidate = new Date(baseStart.getTime() + step * spec.interval * 86_400_000);
      if (candidate.getTime() > untilEndMs) break;
      results.push(candidate);
    }
    return results;
  }

  if (spec.rruleType === 'WEEKLY') {
    const allowedDays = new Set(selectedWeekdays(spec).map((w) => WEEKDAY_TO_JS[w]));
    if (allowedDays.size === 0) allowedDays.add(baseStart.getUTCDay());

    const baseMidnight = Date.UTC(baseStart.getUTCFullYear(), baseStart.getUTCMonth(), baseStart.getUTCDate());
    // Week index relative to baseStart's Monday-Sunday window using UTC epoch week alignment
    const baseDowMon0 = (baseStart.getUTCDay() + 6) % 7;
    const baseWeekStartMs = baseMidnight - baseDowMon0 * 86_400_000;

    for (let weekIdx = 0; results.length < maxEvents; weekIdx++) {
      const weekStartMs = baseWeekStartMs + weekIdx * spec.interval * 7 * 86_400_000;
      for (let dOffset = 0; dOffset < 7; dOffset++) {
        const dayDate = new Date(weekStartMs + dOffset * 86_400_000);
        dayDate.setUTCHours(hh, mm, ss, ms);
        if (dayDate.getTime() < baseStart.getTime()) continue;
        if (!allowedDays.has(dayDate.getUTCDay())) continue;
        if (!withinLimit(dayDate)) return results;
        results.push(dayDate);
      }
      if (weekStartMs > untilEndMs) break;
    }
    return results;
  }

  if (spec.rruleType === 'MONTHLY') {
    for (let step = 0; results.length < maxEvents; step++) {
      const monthTotal = baseStart.getUTCFullYear() * 12 + baseStart.getUTCMonth() + step * spec.interval;
      const year = Math.floor(monthTotal / 12);
      const monthIndex = monthTotal % 12;
      const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
      const targetDay =
        spec.monthBy === 'DAY' && spec.weekday && spec.byday
          ? nthWeekdayInUtcMonth(year, monthIndex, WEEKDAY_TO_JS[spec.weekday], spec.byday)
          : Math.min(spec.day, daysInMonth);
      const candidate = new Date(Date.UTC(year, monthIndex, targetDay, hh, mm, ss, ms));
      if (candidate.getTime() < baseStart.getTime()) continue;
      if (!withinLimit(candidate)) break;
      results.push(candidate);
    }
    return results;
  }

  // YEARLY
  for (let step = 0; results.length < maxEvents; step++) {
    const year = baseStart.getUTCFullYear() + step * spec.interval;
    const monthIndex = baseStart.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const day = Math.min(baseStart.getUTCDate(), daysInMonth);
    const candidate = new Date(Date.UTC(year, monthIndex, day, hh, mm, ss, ms));
    if (!withinLimit(candidate)) break;
    results.push(candidate);
  }
  return results;
}
