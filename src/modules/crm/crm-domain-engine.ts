import type {
  CrmDomainConditionDto,
  CrmDomainExpressionDto,
  CrmDomainField,
  CrmDomainOperator,
  EvaluateCrmVisitInputDto,
} from '@nusa-erp/core-manifest';

export interface DomainCandidateRecord {
  id: string;
  title?: string | null;
  recordType?: 'LEAD' | 'OPPORTUNITY';
  probability?: number | null;
  expectedRevenue?: number | string | { toString(): string } | null;
  priority?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  source?: string | null;
  email?: string | null;
  phone?: string | null;
  teamId?: string | null;
  tags?: Array<{ tagId: string }> | null;
}

const VALID_FIELDS = new Set<CrmDomainField>([
  'probability',
  'expectedRevenue',
  'priority',
  'city',
  'province',
  'country',
  'source',
  'tagId',
  'email',
  'phone',
]);

const VALID_OPERATORS = new Set<CrmDomainOperator>([
  '=',
  '!=',
  '>=',
  '<=',
  '>',
  '<',
  'contains',
  'set',
  'not_set',
]);

const ODOO_FIELD_ALIASES: Record<string, CrmDomainField> = {
  probability: 'probability',
  expected_revenue: 'expectedRevenue',
  expectedRevenue: 'expectedRevenue',
  priority: 'priority',
  city: 'city',
  state_id: 'province',
  province: 'province',
  country_id: 'country',
  country: 'country',
  source_id: 'source',
  source: 'source',
  tag_ids: 'tagId',
  tagId: 'tagId',
  email_from: 'email',
  email: 'email',
  phone: 'phone',
};

function normalizeOperator(op: unknown): CrmDomainOperator {
  const s = String(op ?? '=').trim().toLowerCase();
  if (s === 'ilike' || s === 'like' || s === 'in') return 'contains';
  if (VALID_OPERATORS.has(s as CrmDomainOperator)) return s as CrmDomainOperator;
  return '=';
}

/**
 * Parses structured JSON rules, legacy { city, source, tagId } objects, Odoo-style tuple arrays,
 * or simple key/value & city text filters into a normalized CrmDomainExpressionDto.
 */
export function parseAssignmentDomain(raw?: string | null): CrmDomainExpressionDto {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '[]') return { match: 'AND', rules: [] };

  const normalizedJson =
    trimmed.startsWith('[') && trimmed.includes("'")
      ? trimmed.replace(/'/g, '"')
      : trimmed;

  try {
    const parsed = JSON.parse(normalizedJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (Array.isArray(parsed.rules)) {
        const match = parsed.match === 'OR' ? 'OR' : 'AND';
        const rules: CrmDomainConditionDto[] = parsed.rules
          .filter((r: any) => r && VALID_FIELDS.has(r.field))
          .map((r: any) => ({
            field: r.field as CrmDomainField,
            operator: normalizeOperator(r.operator),
            value: r.value ?? null,
          }));
        return { match, rules };
      }
      // Legacy object format: { city?: string, source?: string, tagId?: string, probabilityMin?: number }
      const rules: CrmDomainConditionDto[] = [];
      if (parsed.city) rules.push({ field: 'city', operator: 'contains', value: String(parsed.city) });
      if (parsed.province) rules.push({ field: 'province', operator: 'contains', value: String(parsed.province) });
      if (parsed.country) rules.push({ field: 'country', operator: 'contains', value: String(parsed.country) });
      if (parsed.source) rules.push({ field: 'source', operator: '=', value: String(parsed.source) });
      if (parsed.tagId) rules.push({ field: 'tagId', operator: '=', value: String(parsed.tagId) });
      if (parsed.probability !== undefined) rules.push({ field: 'probability', operator: '>=', value: Number(parsed.probability) });
      return { match: 'AND', rules };
    }

    if (Array.isArray(parsed)) {
      let match: 'AND' | 'OR' = 'AND';
      const rules: CrmDomainConditionDto[] = [];
      for (const item of parsed) {
        if (item === '|') {
          match = 'OR';
        } else if (Array.isArray(item) && item.length >= 3) {
          const mapped = ODOO_FIELD_ALIASES[String(item[0])];
          if (mapped) {
            const val = item[2];
            if ((val === false || val === null || val === '') && item[1] === '!=') {
              rules.push({ field: mapped, operator: 'set', value: null });
            } else if ((val === false || val === null || val === '') && item[1] === '=') {
              rules.push({ field: mapped, operator: 'not_set', value: null });
            } else {
              rules.push({ field: mapped, operator: normalizeOperator(item[1]), value: val });
            }
          }
        }
      }
      return { match, rules };
    }
  } catch {
    // Fall through to compact text syntax (e.g. "probability>=20", "country=ID", or plain city "Jakarta")
  }

  const kvMatch = trimmed.match(/^([a-zA-Z_]+)\s*(>=|<=|!=|=|>|<)\s*(.+)$/);
  if (kvMatch) {
    const mapped = ODOO_FIELD_ALIASES[kvMatch[1]!];
    if (mapped) {
      const rawVal = kvMatch[3]!.trim().replace(/^["']|["']$/g, '');
      const isNumeric = mapped === 'probability' || mapped === 'expectedRevenue';
      return {
        match: 'AND',
        rules: [{
          field: mapped,
          operator: normalizeOperator(kvMatch[2]),
          value: isNumeric ? Number(rawVal) : rawVal,
        }],
      };
    }
  }

  return {
    match: 'AND',
    rules: [{ field: 'city', operator: 'contains', value: trimmed }],
  };
}

function evaluateCondition(record: DomainCandidateRecord, rule: CrmDomainConditionDto): boolean {
  if (rule.field === 'tagId') {
    const tagIds = (record.tags ?? []).map((t) => t.tagId);
    if (rule.operator === 'set') return tagIds.length > 0;
    if (rule.operator === 'not_set') return tagIds.length === 0;
    const target = String(rule.value ?? '').trim();
    if (!target) return true;
    const has = tagIds.includes(target);
    return rule.operator === '!=' ? !has : has;
  }

  if (rule.field === 'probability' || rule.field === 'expectedRevenue') {
    const actual =
      rule.field === 'probability'
        ? Number(record.probability ?? 0)
        : Number(record.expectedRevenue?.toString?.() ?? record.expectedRevenue ?? 0);
    if (rule.operator === 'set') return actual > 0;
    if (rule.operator === 'not_set') return actual === 0;
    const target = Number(rule.value ?? 0);
    if (!Number.isFinite(target)) return false;
    switch (rule.operator) {
      case '=': return actual === target;
      case '!=': return actual !== target;
      case '>=': return actual >= target;
      case '<=': return actual <= target;
      case '>': return actual > target;
      case '<': return actual < target;
      default: return actual >= target;
    }
  }

  const rawField = (record as unknown as Record<string, unknown>)[rule.field];
  const actualStr = typeof rawField === 'string' ? rawField.trim() : '';
  if (rule.operator === 'set') return actualStr.length > 0;
  if (rule.operator === 'not_set') return actualStr.length === 0;

  const targetStr = String(rule.value ?? '').trim();
  if (!targetStr) return true;

  const a = actualStr.toLowerCase();
  const b = targetStr.toLowerCase();
  switch (rule.operator) {
    case '=': return a === b;
    case '!=': return a !== b;
    case 'contains': return a.includes(b);
    default: return a === b;
  }
}

export function matchesAssignmentDomain(record: DomainCandidateRecord, rawDomain?: string | null): boolean {
  const expr = parseAssignmentDomain(rawDomain);
  if (expr.rules.length === 0) return true;
  return expr.match === 'OR'
    ? expr.rules.some((r) => evaluateCondition(record, r))
    : expr.rules.every((r) => evaluateCondition(record, r));
}

export interface AssignableMemberCandidate {
  id: string;
  userId: string;
  userName: string;
  isActive: boolean;
  assignmentMax: number;
  assignmentOptout?: boolean;
  assignmentDomain?: string | null;
  levelWeight?: number | null;
}

export interface AssignableTeamCandidate {
  id: string;
  name: string;
  sequence: number;
  assignmentEnabled: boolean;
  assignmentOptout?: boolean;
  assignmentDomain?: string | null;
  members: AssignableMemberCandidate[];
}

export interface PlannedLeadAssignment {
  leadId: string;
  teamId: string;
  teamName: string;
  memberRowId: string;
  salespersonId: string;
  salespersonName: string;
  nextLoad: number;
}

/**
 * Pure Odoo 19 weighted quota lead assignment planner.
 * Distributes unassigned leads across eligible teams & members while respecting:
 * - team & member opt-out flags (manual run on a specific team bypasses team opt-out like Odoo's force_quota)
 * - team & member assignment domains
 * - member 30-day capacity (`assignmentMax`) and member level weight (`levelWeight`, where 0 disables assignment)
 */
export function planLeadAssignments(
  leads: DomainCandidateRecord[],
  teams: AssignableTeamCandidate[],
  initialLoads: Map<string, number>,
  options: { targetTeamId?: string; respectTeamOptout?: boolean } = {},
): { planned: PlannedLeadAssignment[]; skippedCount: number } {
  const loads = new Map<string, number>(initialLoads);
  const loadOf = (userId: string) => loads.get(userId) ?? 0;
  const respectOptout = options.respectTeamOptout ?? true;

  const candidateTeams = teams
    .filter((t) => {
      if (options.targetTeamId) return t.id === options.targetTeamId;
      if (!t.assignmentEnabled) return false;
      if (respectOptout && t.assignmentOptout) return false;
      return true;
    })
    .sort((a, b) => a.sequence - b.sequence);

  const planned: PlannedLeadAssignment[] = [];
  let skippedCount = 0;

  const pickEligibleMembers = (team: AssignableTeamCandidate, lead: DomainCandidateRecord) => {
    return team.members
      .filter((m) => {
        if (!m.isActive || m.assignmentOptout) return false;
        if (m.levelWeight !== undefined && m.levelWeight !== null && m.levelWeight <= 0) return false;
        const cap = m.assignmentMax ?? 30;
        if (cap <= 0 || loadOf(m.userId) >= cap) return false;
        if (!matchesAssignmentDomain(lead, m.assignmentDomain)) return false;
        return true;
      })
      .sort((a, b) => {
        const weightA = Math.max(1, a.levelWeight ?? 1);
        const weightB = Math.max(1, b.levelWeight ?? 1);
        const scoreA = loadOf(a.userId) / (Math.max(1, a.assignmentMax) * weightA);
        const scoreB = loadOf(b.userId) / (Math.max(1, b.assignmentMax) * weightB);
        if (Math.abs(scoreA - scoreB) > 1e-9) return scoreA - scoreB;
        return loadOf(a.userId) - loadOf(b.userId);
      });
  };

  for (const lead of leads) {
    // If lead is already pinned to a team, evaluate that team; otherwise pick matching team with highest remaining capacity share
    const matchingTeams = candidateTeams.filter((t) => {
      if (lead.teamId && t.id !== lead.teamId) return false;
      if (!matchesAssignmentDomain(lead, t.assignmentDomain)) return false;
      return pickEligibleMembers(t, lead).length > 0;
    });

    if (matchingTeams.length === 0) {
      skippedCount++;
      continue;
    }

    matchingTeams.sort((a, b) => {
      const remA = a.members.reduce((s, m) => s + Math.max(0, (m.assignmentOptout ? 0 : m.assignmentMax) - loadOf(m.userId)), 0);
      const remB = b.members.reduce((s, m) => s + Math.max(0, (m.assignmentOptout ? 0 : m.assignmentMax) - loadOf(m.userId)), 0);
      if (remB !== remA) return remB - remA;
      return a.sequence - b.sequence;
    });

    const chosenTeam = matchingTeams[0]!;
    const chosenMember = pickEligibleMembers(chosenTeam, lead)[0]!;
    const nextLoad = loadOf(chosenMember.userId) + 1;
    loads.set(chosenMember.userId, nextLoad);

    planned.push({
      leadId: lead.id,
      teamId: chosenTeam.id,
      teamName: chosenTeam.name,
      memberRowId: chosenMember.id,
      salespersonId: chosenMember.userId,
      salespersonName: chosenMember.userName,
      nextLoad,
    });
  }

  return { planned, skippedCount };
}

function addMonthsUtc(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/**
 * Odoo 19 MailActivityType._get_date_deadline():
 * Computes next activity deadline either from completion date (`CURRENT_DATE`)
 * or from the previous activity's deadline (`PREVIOUS_ACTIVITY`).
 */
export function computeChainedActivityDueDate(
  completionDate: Date,
  previousDueDate: Date | null | undefined,
  delayCount: number,
  delayUnit: 'DAYS' | 'WEEKS' | 'MONTHS' = 'DAYS',
  delayFrom: 'CURRENT_DATE' | 'PREVIOUS_ACTIVITY' = 'PREVIOUS_ACTIVITY',
): Date {
  const rawBase = delayFrom === 'PREVIOUS_ACTIVITY' && previousDueDate ? previousDueDate : completionDate;
  const base = new Date(`${rawBase.toISOString().slice(0, 10)}T12:00:00.000Z`);
  const safeCount = Math.max(0, Math.floor(delayCount || 0));
  if (delayUnit === 'MONTHS') return addMonthsUtc(base, safeCount);
  const out = new Date(base.getTime());
  out.setUTCDate(out.getUTCDate() + safeCount * (delayUnit === 'WEEKS' ? 7 : 1));
  return out;
}

/**
 * Guards against malformed regexes and catastrophic backtracking (nested quantifiers) in user-configured URL rules.
 */
export function assertSafeUrlRegex(pattern?: string | null): void {
  if (!pattern || !pattern.trim()) return;
  const trimmed = pattern.trim();
  if (trimmed.length > 300) {
    throw new Error('URL expression must be at most 300 characters');
  }
  // Reject repeating nested quantifiers such as (a+)+, (.*)*, ([a-z]*)+ that trigger catastrophic backtracking
  if (/\([^()]*[+*][^()]*\)(?:[+*]|\{\d+,)/.test(trimmed)) {
    throw new Error('URL expression contains nested quantifiers; simplify the pattern (e.g. ^/pricing or /products/.*)');
  }
  try {
    new RegExp(trimmed, 'i');
  } catch {
    throw new Error('Enter a valid URL regular expression (e.g. ^/pricing or /enterprise)');
  }
}

export interface VisitRuleCandidate {
  id: string;
  name: string;
  sequence: number;
  isActive: boolean;
  urlRegex: string | null;
  countries: string[];
  states: string[];
  industries: string[];
  filterOnSize: boolean;
  companySizeMin: number;
  companySizeMax: number;
}

export function evaluateVisitAgainstRules(
  visit: EvaluateCrmVisitInputDto,
  rules: VisitRuleCandidate[],
): {
  matchedRule: VisitRuleCandidate | null;
  evaluations: Array<{ ruleId: string; ruleName: string; sequence: number; matched: boolean; reason: string }>;
} {
  const rawUrl = (visit.url || '/').trim();
  let urlPath = rawUrl;
  try {
    if (/^https?:\/\//i.test(rawUrl)) {
      const u = new URL(rawUrl);
      urlPath = `${u.pathname}${u.search}`;
    }
  } catch {
    urlPath = rawUrl;
  }
  if (!urlPath.startsWith('/')) urlPath = `/${urlPath}`;

  const sorted = [...rules].filter((r) => r.isActive).sort((a, b) => a.sequence - b.sequence);
  const evaluations: Array<{ ruleId: string; ruleName: string; sequence: number; matched: boolean; reason: string }> = [];
  let matchedRule: VisitRuleCandidate | null = null;

  for (const rule of sorted) {
    const pattern = (rule.urlRegex ?? '').trim();
    let urlMatches = true;
    if (pattern === '/') {
      urlMatches = /^\/(\?.*)?$/.test(urlPath);
    } else if (pattern.length > 0) {
      try {
        assertSafeUrlRegex(pattern);
        urlMatches = new RegExp(pattern, 'i').test(urlPath);
      } catch {
        urlMatches = false;
      }
    }
    if (!urlMatches) {
      evaluations.push({ ruleId: rule.id, ruleName: rule.name, sequence: rule.sequence, matched: false, reason: `URL "${urlPath}" did not match "${pattern}"` });
      continue;
    }

    if (rule.countries.length > 0) {
      const vc = (visit.country ?? '').trim().toLowerCase();
      if (!vc || !rule.countries.some((c) => c.trim().toLowerCase() === vc)) {
        evaluations.push({ ruleId: rule.id, ruleName: rule.name, sequence: rule.sequence, matched: false, reason: `Visitor country "${visit.country || 'unknown'}" not in [${rule.countries.join(', ')}]` });
        continue;
      }
    }

    if (rule.states.length > 0) {
      const vs = (visit.state ?? '').trim().toLowerCase();
      if (!vs || !rule.states.some((s) => s.trim().toLowerCase() === vs)) {
        evaluations.push({ ruleId: rule.id, ruleName: rule.name, sequence: rule.sequence, matched: false, reason: `Visitor region "${visit.state || 'unknown'}" not in [${rule.states.join(', ')}]` });
        continue;
      }
    }

    if (rule.industries.length > 0) {
      const vi = (visit.industry ?? '').trim().toLowerCase();
      if (!vi || !rule.industries.some((ind) => ind.trim().toLowerCase() === vi || vi.includes(ind.trim().toLowerCase()))) {
        evaluations.push({ ruleId: rule.id, ruleName: rule.name, sequence: rule.sequence, matched: false, reason: `Industry "${visit.industry || 'unknown'}" not in [${rule.industries.join(', ')}]` });
        continue;
      }
    }

    if (rule.filterOnSize) {
      const size = visit.companySize;
      if (size === null || size === undefined || !Number.isFinite(Number(size)) || Number(size) < rule.companySizeMin || Number(size) > rule.companySizeMax) {
        evaluations.push({
          ruleId: rule.id,
          ruleName: rule.name,
          sequence: rule.sequence,
          matched: false,
          reason: `Company size (${size ?? 'unknown'}) outside ${rule.companySizeMin}–${rule.companySizeMax} employees`,
        });
        continue;
      }
    }

    const isWinner = matchedRule === null;
    if (isWinner) matchedRule = rule;
    evaluations.push({
      ruleId: rule.id,
      ruleName: rule.name,
      sequence: rule.sequence,
      matched: true,
      reason: isWinner ? 'Matched (selected by highest priority sequence)' : `Also matched, shadowed by "${matchedRule!.name}"`,
    });
  }

  return { matchedRule, evaluations };
}

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.id',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
]);

export interface LeadEnrichInput {
  email?: string | null;
  website?: string | null;
  companyName?: string | null;
  phone?: string | null;
  street?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  postalCode?: string | null;
}

export interface LeadEnrichPartnerMatch {
  id: string;
  name: string;
  phone?: string | null;
  website?: string | null;
  street?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  postalCode?: string | null;
}

/**
 * Extracts a corporate domain from email or website (skipping consumer webmail hosts like Gmail/Yahoo)
 * and proposes non-destructive updates for blank company/website/address fields (Odoo crm_iap_enrich parity).
 */
export function deriveLeadEnrichmentFromDomain(
  lead: LeadEnrichInput,
  partnerMatch?: LeadEnrichPartnerMatch | null,
): { domain: string | null; isFreeEmail: boolean; patch: Record<string, string> } {
  let domain: string | null = null;
  let isFreeEmail = false;

  const email = (lead.email ?? '').trim().toLowerCase();
  const atIdx = email.indexOf('@');
  if (atIdx > 0 && atIdx < email.length - 1) {
    const emailDomain = email.slice(atIdx + 1);
    if (FREE_EMAIL_DOMAINS.has(emailDomain)) isFreeEmail = true;
    else domain = emailDomain;
  }

  if (!domain && lead.website?.trim()) {
    try {
      const urlStr = lead.website.trim().startsWith('http') ? lead.website.trim() : `https://${lead.website.trim()}`;
      const host = new URL(urlStr).hostname.replace(/^www\./i, '').toLowerCase();
      if (host && !FREE_EMAIL_DOMAINS.has(host)) domain = host;
    } catch {
      // Ignore malformed website
    }
  }

  const patch: Record<string, string> = {};
  if (partnerMatch) {
    if (!lead.companyName?.trim() && partnerMatch.name) patch.companyName = partnerMatch.name;
    if (!lead.website?.trim() && partnerMatch.website) patch.website = partnerMatch.website;
    if (!lead.phone?.trim() && partnerMatch.phone) patch.phone = partnerMatch.phone;
    if (!lead.street?.trim() && partnerMatch.street) patch.street = partnerMatch.street;
    if (!lead.city?.trim() && partnerMatch.city) patch.city = partnerMatch.city;
    if (!lead.province?.trim() && partnerMatch.province) patch.province = partnerMatch.province;
    if (!lead.country?.trim() && partnerMatch.country) patch.country = partnerMatch.country;
    if (!lead.postalCode?.trim() && partnerMatch.postalCode) patch.postalCode = partnerMatch.postalCode;
    return { domain, isFreeEmail, patch };
  }

  if (domain) {
    if (!lead.website?.trim()) patch.website = `https://${domain}`;
    if (!lead.companyName?.trim()) {
      const root = domain.split('.')[0] ?? domain;
      patch.companyName = root
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
    }
    if (!lead.country?.trim() && domain.endsWith('.id')) patch.country = 'Indonesia';
  }

  return { domain, isFreeEmail, patch };
}
