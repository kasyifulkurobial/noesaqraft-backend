import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeUrlRegex,
  computeChainedActivityDueDate,
  deriveLeadEnrichmentFromDomain,
  evaluateVisitAgainstRules,
  matchesAssignmentDomain,
  parseAssignmentDomain,
  planLeadAssignments,
} from '../dist/modules/crm/crm-domain-engine.js';
import {
  classifyLeadGeneration,
  inferCrmActivityCode,
  resolveRecordMemberLevelId,
} from '../dist/modules/crm/crm-reports.service.js';

test('Assignment domain engine supports structured AND/OR rules, Odoo tuples, and legacy filters', () => {
  const highProbLead = {
    id: 'l-1',
    probability: 35,
    expectedRevenue: '120000000.00',
    priority: 'HIGH',
    city: 'Jakarta Selatan',
    country: 'Indonesia',
    source: 'Website',
    email: 'buyer@enterprise.co.id',
    tags: [{ tagId: 'tag-vip' }],
  };
  const lowProbLead = {
    id: 'l-2',
    probability: 10,
    expectedRevenue: '15000000.00',
    priority: 'LOW',
    city: 'Bandung',
    country: 'Indonesia',
    source: 'Cold Call',
    email: null,
    tags: [],
  };

  const structuredDomain = JSON.stringify({
    match: 'AND',
    rules: [
      { field: 'probability', operator: '>=', value: 20 },
      { field: 'city', operator: 'contains', value: 'jakarta' },
      { field: 'tagId', operator: '=', value: 'tag-vip' },
      { field: 'email', operator: 'set' },
    ],
  });
  assert.equal(matchesAssignmentDomain(highProbLead, structuredDomain), true);
  assert.equal(matchesAssignmentDomain(lowProbLead, structuredDomain), false);

  // Odoo 19 tuple domain syntax [['probability', '>=', 20]]
  const odooTuple = "[['probability', '>=', 20]]";
  assert.equal(parseAssignmentDomain(odooTuple).rules[0]?.field, 'probability');
  assert.equal(matchesAssignmentDomain(highProbLead, odooTuple), true);
  assert.equal(matchesAssignmentDomain(lowProbLead, odooTuple), false);

  // Legacy { city, source } JSON object
  const legacyJson = JSON.stringify({ city: 'Bandung', source: 'Cold Call' });
  assert.equal(matchesAssignmentDomain(lowProbLead, legacyJson), true);
  assert.equal(matchesAssignmentDomain(highProbLead, legacyJson), false);
});

test('Weighted 30-day quota lead assignment respects member levels, opt-out, quotas, and specialty filters', () => {
  const leads = [
    { id: 'lead-1', probability: 40, city: 'Jakarta' },
    { id: 'lead-2', probability: 45, city: 'Jakarta' },
    { id: 'lead-3', probability: 50, city: 'Jakarta' },
    { id: 'lead-4', probability: 55, city: 'Surabaya' },
    { id: 'lead-5', probability: 5, city: 'Jakarta' }, // fails team domain probability >= 20
  ];

  const teams = [
    {
      id: 'team-enterprise',
      name: 'Enterprise Sales',
      sequence: 10,
      assignmentEnabled: true,
      assignmentOptout: false,
      assignmentDomain: JSON.stringify({
        match: 'AND',
        rules: [{ field: 'probability', operator: '>=', value: 20 }],
      }),
      members: [
        // Gold tier (3x weight), quota 30
        { id: 'm-gold', userId: 'u-gold', userName: 'Gold AE', isActive: true, assignmentMax: 30, assignmentOptout: false, levelWeight: 3 },
        // Bronze tier (1x weight), quota 30
        { id: 'm-bronze', userId: 'u-bronze', userName: 'Bronze AE', isActive: true, assignmentMax: 30, assignmentOptout: false, levelWeight: 1 },
        // Paused member (opt-out)
        { id: 'm-paused', userId: 'u-paused', userName: 'Paused AE', isActive: true, assignmentMax: 30, assignmentOptout: true, levelWeight: 3 },
        // Zero-weight level (Odoo: 0 means no automatic assignment)
        { id: 'm-zero', userId: 'u-zero', userName: 'Zero Weight AE', isActive: true, assignmentMax: 30, assignmentOptout: false, levelWeight: 0 },
      ],
    },
  ];

  const initialLoads = new Map([
    ['u-gold', 1],
    ['u-bronze', 1],
  ]);

  const { planned, skippedCount } = planLeadAssignments(leads, teams, initialLoads);
  assert.equal(planned.length, 4);
  assert.equal(skippedCount, 1); // lead-5 skipped due to probability < 20
  assert.equal(planned.some((p) => p.salespersonId === 'u-paused'), false);
  assert.equal(planned.some((p) => p.salespersonId === 'u-zero'), false);

  // With 3x weight vs 1x weight and equal starting load (1), Gold AE gets priority allocation
  const goldCount = planned.filter((p) => p.salespersonId === 'u-gold').length;
  const bronzeCount = planned.filter((p) => p.salespersonId === 'u-bronze').length;
  assert.ok(goldCount > bronzeCount, `Expected Gold AE (${goldCount}) to receive more leads than Bronze AE (${bronzeCount})`);
});

test('Activity Type chaining deadline calculation matches Odoo 19 PREVIOUS_ACTIVITY vs CURRENT_DATE', () => {
  const previousDeadline = new Date('2026-12-20T12:00:00.000Z');
  const completedLateOn = new Date('2026-12-26T15:30:00.000Z');

  // +5 days after previous activity deadline -> 2026-12-25
  const fromDeadline = computeChainedActivityDueDate(completedLateOn, previousDeadline, 5, 'DAYS', 'PREVIOUS_ACTIVITY');
  assert.equal(fromDeadline.toISOString().slice(0, 10), '2026-12-25');

  // +5 days after previous activity completion date -> 2026-12-31
  const fromCompletion = computeChainedActivityDueDate(completedLateOn, previousDeadline, 5, 'DAYS', 'CURRENT_DATE');
  assert.equal(fromCompletion.toISOString().slice(0, 10), '2026-12-31');

  // +2 weeks after completion date -> 2027-01-09
  const twoWeeks = computeChainedActivityDueDate(completedLateOn, previousDeadline, 2, 'WEEKS', 'CURRENT_DATE');
  assert.equal(twoWeeks.toISOString().slice(0, 10), '2027-01-09');
});

test('Visits to Leads rule matcher enforces priority sequence, URL regex safety, geo, industry, and headcount', () => {
  assert.throws(() => assertSafeUrlRegex('(a+)+'), /nested quantifiers/i);
  assert.doesNotThrow(() => assertSafeUrlRegex('^/pricing(/.*)?$'));

  const rules = [
    {
      id: 'r-enterprise',
      name: 'Enterprise Pricing ID',
      sequence: 10,
      isActive: true,
      urlRegex: '^/pricing',
      countries: ['Indonesia'],
      states: [],
      industries: ['Manufacturing'],
      filterOnSize: true,
      companySizeMin: 100,
      companySizeMax: 5000,
    },
    {
      id: 'r-general',
      name: 'General Website Catch-All',
      sequence: 20,
      isActive: true,
      urlRegex: null,
      countries: ['Indonesia'],
      states: [],
      industries: [],
      filterOnSize: false,
      companySizeMin: 1,
      companySizeMax: 1000,
    },
  ];

  const enterpriseHit = evaluateVisitAgainstRules(
    {
      url: 'https://nusa.co.id/pricing/enterprise?plan=pro',
      country: 'Indonesia',
      industry: 'Manufacturing & Industrial',
      companySize: 250,
    },
    rules,
  );
  assert.equal(enterpriseHit.matchedRule?.id, 'r-enterprise');

  const smallCompanyFallback = evaluateVisitAgainstRules(
    {
      url: '/pricing',
      country: 'Indonesia',
      industry: 'Manufacturing',
      companySize: 25, // < 100 min for r-enterprise, falls through to r-general
    },
    rules,
  );
  assert.equal(smallCompanyFallback.matchedRule?.id, 'r-general');
});

test('CRM reporting classifies Lead Generation channels, resolves Member Levels, and maps Activity Type codes', () => {
  assert.equal(classifyLeadGeneration({ leadMiningRequestId: 'lm-1', source: null }), 'LEAD_MINING');
  assert.equal(classifyLeadGeneration({ leadMiningRequestId: null, source: 'Lead Mining' }), 'LEAD_MINING');
  assert.equal(classifyLeadGeneration({ visitRuleId: 'vr-1', source: null }), 'VISIT_RULE');
  assert.equal(classifyLeadGeneration({ visitRuleId: null, source: 'Website Visit' }), 'VISIT_RULE');
  assert.equal(classifyLeadGeneration({ leadMiningRequestId: null, visitRuleId: null, source: 'Referral' }), 'ORGANIC');

  const byTeamUser = new Map([['team-1:user-1', 'lvl-gold']]);
  const byUser = new Map([['user-1', 'lvl-silver']]);
  // Partner member level takes precedence (Odoo res.partner.grade), then team-member tier, then user tier
  assert.equal(
    resolveRecordMemberLevelId({ contactMemberLevelId: 'lvl-platinum', teamId: 'team-1', ownerId: 'user-1' }, byTeamUser, byUser),
    'lvl-platinum',
  );
  assert.equal(
    resolveRecordMemberLevelId({ contactMemberLevelId: null, teamId: 'team-1', ownerId: 'user-1' }, byTeamUser, byUser),
    'lvl-gold',
  );
  assert.equal(
    resolveRecordMemberLevelId({ contactMemberLevelId: null, teamId: null, ownerId: 'user-1' }, byTeamUser, byUser),
    'lvl-silver',
  );

  assert.equal(inferCrmActivityCode({ name: 'Follow-up Phone Call', category: 'PHONECALL' }), 'CALL');
  assert.equal(inferCrmActivityCode({ name: 'Send Proposal Email', category: 'NONE' }), 'EMAIL');
  assert.equal(inferCrmActivityCode({ name: 'Demo Meeting', category: 'MEETING' }), 'MEETING');
  assert.equal(inferCrmActivityCode({ name: 'Prepare Contract', category: 'NONE' }), 'TODO');
});

test('Lead enrichment extracts corporate domain, skips consumer webmail, and fills only blank fields', () => {
  const freeMail = deriveLeadEnrichmentFromDomain({
    email: 'buyer@gmail.com',
    website: '',
    companyName: '',
  });
  assert.equal(freeMail.isFreeEmail, true);
  assert.equal(freeMail.domain, null);
  assert.deepEqual(freeMail.patch, {});

  const corpDomain = deriveLeadEnrichmentFromDomain({
    email: 'procurement@solar-it.co.id',
    website: '',
    companyName: '',
    country: '',
  });
  assert.equal(corpDomain.domain, 'solar-it.co.id');
  assert.equal(corpDomain.patch.website, 'https://solar-it.co.id');
  assert.equal(corpDomain.patch.companyName, 'Solar It');
  assert.equal(corpDomain.patch.country, 'Indonesia');

  // Existing user values must never be overwritten when directory partner matches
  const matched = deriveLeadEnrichmentFromDomain(
    {
      email: 'jga@solar.example.com',
      companyName: 'Custom Entered Name',
      city: 'Bandung',
    },
    {
      id: 'c-1',
      name: 'Solar IT Corp',
      phone: '+62 21 555 0199',
      website: 'https://solar.example.com',
      city: 'Jakarta',
      country: 'Indonesia',
    },
  );
  assert.equal(matched.patch.companyName, undefined);
  assert.equal(matched.patch.city, undefined);
  assert.equal(matched.patch.phone, '+62 21 555 0199');
  assert.equal(matched.patch.country, 'Indonesia');
});
