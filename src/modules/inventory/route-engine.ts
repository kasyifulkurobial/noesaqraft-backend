import { createHash } from 'crypto';
import type { StockOperationType, StockRuleAction, StockRuleSupply } from '@prisma/client';

/** One document of a chain */
export interface RouteStep {
  type: StockOperationType;
  from: string;
  to: string;
  label: string;
  operationTypeId?: string | null;
  /** Days between this document and the next one */
  leadDays?: number;
  routeId?: string | null;
}

export interface RouteWarehouse {
  id: string;
  code: string;
  stockLocationId: string | null;
  inputLocationId: string | null;
  qualityLocationId: string | null;
  packingLocationId: string | null;
  outputLocationId: string | null;
  receptionSteps: string;
  deliverySteps: string;
  resupplyFromIds: string[];
}

export interface RouteRule {
  routeId: string | null;
  action: StockRuleAction;
  /** Null when the goods are bought or made */
  from: string | null;
  to: string;
  supply: StockRuleSupply;
  operationTypeId?: string | null;
  leadDays?: number;
  isAutomatic?: boolean;
  warehouseId?: string | null;
}

/** What brings a sold product to the customer: the documents in the order the goods move, and what is ordered for it, if anything */
export interface SupplyPlan {
  /** Documents with the same key form one chain; null = the standard steps of the warehouse */
  key: string | null;
  steps: RouteStep[];
  action: 'BUY' | 'MANUFACTURE' | null;
  /** True: the whole quantity is ordered and the delivery waits for it. False: only what stock cannot cover is ordered */
  waits: boolean;
  /** Where the first document takes the goods */
  locationId: string;
}

const MAX_STEPS = 12;

/**
 * The documents a warehouse route creates for an order, or null for a one-step warehouse (or a route whose locations are
 * not set up: the order then falls back to a single document).
 */
export function routeSteps(kind: 'sales' | 'purchase', wh: Omit<RouteWarehouse, 'id' | 'code' | 'resupplyFromIds'>, locations: { sourceLocationId: string; destinationLocationId: string }): RouteStep[] | null {
  const stock = wh.stockLocationId;
  if (!stock) return null;
  if (kind === 'sales') {
    const customer = locations.destinationLocationId;
    if (wh.deliverySteps === 'pick_ship' && wh.outputLocationId) {
      return [
        { type: 'INTERNAL_TRANSFER', from: stock, to: wh.outputLocationId, label: 'Pick' },
        { type: 'DELIVERY', from: wh.outputLocationId, to: customer, label: 'Pengiriman pelanggan' },
      ];
    }
    if (wh.deliverySteps === 'pick_pack_ship' && wh.packingLocationId && wh.outputLocationId) {
      return [
        { type: 'INTERNAL_TRANSFER', from: stock, to: wh.packingLocationId, label: 'Pick' },
        { type: 'INTERNAL_TRANSFER', from: wh.packingLocationId, to: wh.outputLocationId, label: 'Pack' },
        { type: 'DELIVERY', from: wh.outputLocationId, to: customer, label: 'Pengiriman pelanggan' },
      ];
    }
    return null;
  }
  const supplier = locations.sourceLocationId;
  if (wh.receptionSteps === 'two_steps' && wh.inputLocationId) {
    return [
      { type: 'RECEIPT', from: supplier, to: wh.inputLocationId, label: 'Penerimaan' },
      { type: 'INTERNAL_TRANSFER', from: wh.inputLocationId, to: stock, label: 'Simpan ke gudang' },
    ];
  }
  if (wh.receptionSteps === 'three_steps' && wh.inputLocationId && wh.qualityLocationId) {
    return [
      { type: 'RECEIPT', from: supplier, to: wh.inputLocationId, label: 'Penerimaan' },
      { type: 'INTERNAL_TRANSFER', from: wh.inputLocationId, to: wh.qualityLocationId, label: 'Kontrol kualitas' },
      { type: 'INTERNAL_TRANSFER', from: wh.qualityLocationId, to: stock, label: 'Simpan ke gudang' },
    ];
  }
  return null;
}

const pull = (from: string, to: string, supply: StockRuleSupply, routeId: string | null = null): RouteRule => ({ routeId, action: 'PULL', from, to, supply });

/** The standard delivery steps of a warehouse as rules, so a route can take over at any of them */
export function stepRules(steps: RouteStep[]): RouteRule[] {
  return steps.map((s, i) => pull(s.from, s.to, i === 0 ? 'STOCK' : 'ORDER'));
}

/** What a built-in route does in one warehouse. Like in Odoo its rules follow the steps the warehouse is set to. */
export function systemRules(route: { id: string; systemKey: string }, wh: RouteWarehouse, places: { customer: string; transit: string; stockOf: Map<string, string | null> }): RouteRule[] {
  const stock = wh.stockLocationId;
  if (!stock) return [];
  const buy = (to: string): RouteRule => ({ routeId: route.id, action: 'BUY', from: null, to, supply: 'STOCK' });
  const firstStop = routeSteps('sales', wh, { sourceLocationId: stock, destinationLocationId: places.customer })?.[0]?.to ?? places.customer;
  if (route.systemKey === 'MTO') return [pull(stock, firstStop, 'ORDER', route.id)];
  if (route.systemKey === 'BUY') return [buy(stock)];
  if (route.systemKey === 'MANUFACTURE') return [{ ...buy(stock), action: 'MANUFACTURE' }];
  if (route.systemKey === 'CROSS_DOCK') {
    // Without an input and an output area the goods can only go through the stock: bought to order
    if (!crossDocks(wh)) return [pull(stock, firstStop, 'ORDER', route.id), buy(stock)];
    return [pull(wh.outputLocationId!, places.customer, 'ORDER', route.id), pull(wh.inputLocationId!, wh.outputLocationId!, 'ORDER', route.id), buy(wh.inputLocationId!)];
  }
  const [kind, to, from] = route.systemKey.split(':');
  const source = from && places.stockOf.get(from);
  if (kind !== 'RESUPPLY' || to !== wh.id || !source || !wh.resupplyFromIds.includes(from)) return [];
  return [pull(places.transit, stock, 'ORDER', route.id), pull(source, places.transit, 'STOCK', route.id)];
}

export const crossDocks = (wh: RouteWarehouse) => Boolean(wh.inputLocationId && wh.outputLocationId && wh.receptionSteps !== 'one_step' && wh.deliverySteps !== 'ship_only');

/** The closest location with a fitting rule wins, and there the first source that has one (Odoo `_get_rule`) */
function ruleAt(at: string, sources: RouteRule[][], parents: Map<string, string | null>, fits: (r: RouteRule, location: string) => boolean): RouteRule | null {
  for (let location: string | null | undefined = at, depth = 0; location && depth < MAX_STEPS; location = parents.get(location), depth++) {
    for (const rules of sources) {
      const rule = rules.find((r) => fits(r, location!));
      if (rule) return rule;
    }
  }
  return null;
}

/**
 * Walks back from the customer to where the goods come from. `sources` are lists of rules, the most important first; the last one
 * holds the standard steps of the warehouse. Returns why it cannot be done as `error`.
 */
export function planSupply(input: { customer: string; warehouseId: string; sources: RouteRule[][]; standard: RouteStep[]; parents: Map<string, string | null>; labelOf?: (locationId: string) => string }): SupplyPlan | { error: string; at?: string } {
  const { customer, warehouseId, sources, standard, parents } = input;
  const label = (id: string) => input.labelOf?.(id) ?? id;
  const steps: RouteStep[] = [];
  const seen = new Set<string>();
  let at = customer;
  let action: SupplyPlan['action'] = null;
  let waits = true;
  for (;;) {
    if (seen.has(at) || steps.length > MAX_STEPS) return { error: `the rules go round in a circle at ${label(at)}` };
    seen.add(at);
    const rule = ruleAt(at, sources, parents, (r, location) => r.to === location && r.action !== 'PUSH' && (!r.warehouseId || r.warehouseId === warehouseId));
    if (!rule) return { error: `no rule brings it to ${label(at)}`, at };
    if (rule.action === 'BUY' || rule.action === 'MANUFACTURE') {
      action = rule.action;
      break;
    }
    steps.unshift({ type: at === customer ? 'DELIVERY' : 'INTERNAL_TRANSFER', from: rule.from!, to: at, label: 'Rute', operationTypeId: rule.operationTypeId ?? null, leadDays: rule.leadDays ?? 0, routeId: rule.routeId });
    at = rule.from!;
    if (rule.supply === 'STOCK') break;
    if (rule.supply === 'STOCK_ELSE_ORDER') waits = false;
  }
  if (steps.length === 0) return { error: 'the goods have to be taken from a location of yours' };
  const usual = steps.length === standard.length && steps.every((s, i) => s.from === standard[i]!.from && s.to === standard[i]!.to && !s.operationTypeId && !s.leadDays);
  return { key: usual ? null : stepsKey(steps), steps, action, waits: action !== null && waits, locationId: at };
}

export function stepsKey(steps: RouteStep[]): string {
  return createHash('sha1').update(JSON.stringify(steps.map((s) => [s.type, s.from, s.to, s.operationTypeId ?? null, s.leadDays ?? 0]))).digest('hex');
}

/** The rule that sends goods on from where they arrived (Odoo `_get_push_rule`) */
export function pushRuleFrom(at: string, sources: RouteRule[][], parents: Map<string, string | null>, warehouseId: string | null): RouteRule | null {
  // Goods that are already inside the destination (a shelf below the source) are not sent there again
  const inside = new Set<string>();
  return ruleAt(at, sources, parents, (r, location) => {
    inside.add(location);
    return r.from === location && !inside.has(r.to) && (r.action === 'PUSH' || r.action === 'PULL_PUSH') && (!r.warehouseId || r.warehouseId === warehouseId);
  });
}
