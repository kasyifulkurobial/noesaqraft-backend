import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecurrenceName,
  buildRruleString,
  expandOccurrenceStarts,
  normalizeRecurrenceSpec,
} from '../src/modules/calendar/calendar-recurrence.util.ts';

test('weekly recurrence expands exact weekdays and preserves time of day', () => {
  const start = new Date('2027-01-04T09:30:00Z'); // Monday
  const spec = normalizeRecurrenceSpec(start, {
    rruleType: 'WEEKLY',
    interval: 1,
    mon: true,
    wed: true,
    endType: 'COUNT',
    count: 4,
  });

  const starts = expandOccurrenceStarts(start, spec);
  assert.equal(starts.length, 4);
  assert.deepEqual(
    starts.map((d) => d.toISOString()),
    [
      '2027-01-04T09:30:00.000Z',
      '2027-01-06T09:30:00.000Z',
      '2027-01-11T09:30:00.000Z',
      '2027-01-13T09:30:00.000Z',
    ],
  );
  assert.equal(buildRruleString(spec), 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE;COUNT=4');
  assert.equal(buildRecurrenceName(spec), 'Every 1 Weeks on Monday, Wednesday for 4 events');
});

test('monthly day-of-month clamps day 31 in shorter months and stops at UNTIL', () => {
  const start = new Date('2027-01-31T08:00:00Z');
  const spec = normalizeRecurrenceSpec(start, {
    rruleType: 'MONTHLY',
    monthBy: 'DATE',
    day: 31,
    interval: 1,
    endType: 'END_DATE',
    until: '2027-04-30',
  });

  const starts = expandOccurrenceStarts(start, spec);
  assert.deepEqual(
    starts.map((d) => d.toISOString().slice(0, 10)),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'],
  );
});

test('monthly nth weekday finds last Friday properly', () => {
  const start = new Date('2027-01-29T14:00:00Z');
  const spec = normalizeRecurrenceSpec(start, {
    rruleType: 'MONTHLY',
    monthBy: 'DAY',
    byday: '-1',
    weekday: 'FRI',
    interval: 1,
    endType: 'COUNT',
    count: 3,
  });

  const starts = expandOccurrenceStarts(start, spec);
  assert.deepEqual(
    starts.map((d) => d.toISOString().slice(0, 10)),
    ['2027-01-29', '2027-02-26', '2027-03-26'],
  );
});
