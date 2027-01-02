import type { MpsCellDto, MpsPeriodDto, MpsScale, MpsTrigger } from '@nusa-erp/core-manifest';
import { addDays } from '../../common/module-support';

// The arithmetic of the master production schedule (Odoo 19 mrp_mps get_production_schedule_view_state). Pure functions, no database.

export const PERIOD_COUNT: Record<MpsScale, number> = { DAY: 30, WEEK: 12, MONTH: 12, YEAR: 3 };

/** First day of the period `day` is in; weeks start on Monday */
function startOf(scale: MpsScale, day: string): string {
  if (scale === 'YEAR') return `${day.slice(0, 4)}-01-01`;
  if (scale === 'MONTH') return `${day.slice(0, 7)}-01`;
  if (scale === 'WEEK') return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return day;
}

function next(scale: MpsScale, start: string): string {
  if (scale === 'DAY') return addDays(start, 1);
  if (scale === 'WEEK') return addDays(start, 7);
  // 32 days after the first of a month is always in the next one, 366 after 1 January always in the next year
  return startOf(scale, addDays(start, scale === 'MONTH' ? 32 : 366));
}

/** The periods from the one `today` is in; `yearsBack` gives the same periods of an earlier year */
export function periodsOf(scale: MpsScale, today: string, yearsBack = 0): MpsPeriodDto[] {
  const year = String(Number(today.slice(0, 4)) - yearsBack);
  // 29 February does not exist a year earlier
  const day = `${year}${today.slice(4)}`.replace(/-02-29$/, yearsBack ? '-02-28' : '-02-29');
  const periods: MpsPeriodDto[] = [];
  for (let start = startOf(scale, day); periods.length < PERIOD_COUNT[scale]; start = next(scale, start)) periods.push({ start, end: addDays(next(scale, start), -1) });
  return periods;
}

/** Index of the period a day falls in; a day before the first period counts in the first one, a day after the last in none */
export function periodIndex(periods: MpsPeriodDto[], day: string): number {
  return periods.findIndex((p) => day <= p.end);
}

export interface PlanSchedule {
  id: string;
  productId: string;
  warehouseId: string;
  safetyStock: number;
  minToReplenish: number;
  trigger: MpsTrigger;
  leadDays: number;
  /** The part of the lead time that goes by before the production starts, while its components are on their way */
  prepareDays: number;
  /** Never ordered itself: what it needs is passed on to its components */
  isKit: boolean;
  /** Smallest quantity the product is counted in */
  precision: number;
  onHand: number;
  forecasts: Array<{ day: string; forecast: number; replenish: number | null; launched: boolean }>;
  /** Scheduled products (same warehouse) this one is made of, with the quantity one unit takes */
  children: Array<{ id: string; ratio: number }>;
}

/** Quantities per period, in base units */
export interface PlanFlows {
  demand: number[];
  demandDone: number[];
  indirect: number[];
  indirectDone: number[];
  incoming: number[];
  incomingDone: number[];
  lastYear: number[];
  twoYearsAgo: number[];
}

const q4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;
/** Rounded up to what the unit can count: a plan may not fall short by a fraction */
const roundUp = (n: number, precision: number) => q4(Math.ceil(q4(n / precision)) * precision);

/** Parents before their components, so the demand of a component is complete when its turn comes */
function parentsFirst(schedules: PlanSchedule[]): PlanSchedule[] {
  const byId = new Map(schedules.map((s) => [s.id, s]));
  const done = new Set<string>();
  const order: PlanSchedule[] = [];
  const visit = (s: PlanSchedule) => {
    if (done.has(s.id)) return;
    done.add(s.id);
    for (const c of s.children) {
      const child = byId.get(c.id);
      if (child) visit(child);
    }
    order.unshift(s);
  };
  schedules.forEach(visit);
  return order;
}

export function computePlan(schedules: PlanSchedule[], flowsOf: (id: string) => PlanFlows, periods: MpsPeriodDto[], today: string): Map<string, MpsCellDto[]> {
  const result = new Map<string, MpsCellDto[]>();
  /** Needed by the production of other schedules: id -> period -> quantity, and the first day it is needed */
  const needs = new Map<string, Array<{ quantity: number; day: string } | undefined>>();

  for (const s of parentsFirst(schedules)) {
    const flows = flowsOf(s.id);
    const need = needs.get(s.id) ?? [];
    // What the current period already received and used is part of its plan, so it starts from the stock at its first day
    let stock = q4(s.onHand - flows.incomingDone[0]! + flows.demandDone[0]! + flows.indirectDone[0]!);
    const orderBy = addDays(today, s.leadDays);
    let nextFound = false;

    const cells = periods.map((p, i): MpsCellDto => {
      const saved = s.forecasts.filter((f) => f.day >= p.start && f.day <= p.end);
      const typed = saved.filter((f) => f.replenish !== null);
      const forecast = q4(saved.reduce((a, f) => a + f.forecast, 0));
      const indirectDemand = roundUp(need[i]?.quantity ?? 0, s.precision);
      const incoming = q4(flows.incoming[i]! + flows.incomingDone[i]!);
      const left = stock - forecast - indirectDemand;
      const missing = q4(s.safetyStock - left);
      const toReplenish = typed.length ? q4(typed.reduce((a, f) => a + f.replenish!, 0)) : missing <= 0 ? 0 : roundUp(Math.max(missing, s.minToReplenish), s.precision);
      const actualDemand = q4(flows.demand[i]! + flows.demandDone[i]!);
      const indirectActual = q4(flows.indirect[i]! + flows.indirectDone[i]!);
      const arrives = Math.max(incoming, toReplenish);

      const launched = saved.some((f) => f.launched);
      const inReach = p.start <= orderBy;
      const state =
        s.trigger === 'NEVER' || s.isKit ? 'TO_LAUNCH'
        : incoming < toReplenish && launched ? 'TO_RELAUNCH'
        : incoming > toReplenish ? 'TO_CORRECT'
        : incoming === toReplenish && (inReach || (launched && toReplenish > 0)) ? 'LAUNCHED'
        : 'TO_LAUNCH';
      const open = s.trigger !== 'NEVER' && !s.isKit && toReplenish > incoming;
      const isNext = open && !nextFound;
      nextFound ||= open;

      if (toReplenish > 0) {
        // The components are needed when the production starts: the time it takes before the first day the product itself is needed
        const wanted = [need[i]?.day, ...saved.filter((f) => f.forecast > 0).map((f) => f.day)].filter((d): d is string => Boolean(d)).sort()[0] ?? p.start;
        const day = [addDays(wanted, -Math.max(0, s.leadDays - s.prepareDays)), today].sort()[1]!;
        const at = periodIndex(periods, day);
        for (const c of s.children) {
          const list = needs.get(c.id) ?? [];
          const before = list[at];
          list[at] = { quantity: q4((before?.quantity ?? 0) + toReplenish * c.ratio), day: before && before.day < day ? before.day : day };
          needs.set(c.id, list);
        }
      }

      const cell: MpsCellDto = {
        startingStock: stock,
        actualDemand,
        indirectActual,
        lastYear: q4(flows.lastYear[i]!),
        twoYearsAgo: q4(flows.twoYearsAgo[i]!),
        forecast,
        indirectDemand,
        incoming,
        toReplenish,
        isManual: typed.length > 0,
        forecastedStock: q4(left + arrives),
        availableToPromise: q4(stock - actualDemand - indirectActual + arrives),
        state,
        isDue: open && inReach,
        isNext,
      };
      stock = cell.forecastedStock;
      return cell;
    });
    result.set(s.id, cells);
  }
  return result;
}
