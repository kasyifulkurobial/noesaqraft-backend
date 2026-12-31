import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeHolidayFeeds,
  normalizeIsoDate,
  parseDayoffApiHolidays,
  parseGoogleIcsHolidays,
  parseNagerDateHolidays,
  resolveHolidayFeedUrl,
} from '../dist/modules/calendar/calendar-holidays.util.js';

test('resolveHolidayFeedUrl substitutes {year} and rejects empty or unsafe schemes', () => {
  assert.equal(resolveHolidayFeedUrl('https://holidays.example.test/api?year={year}', 2028), 'https://holidays.example.test/api?year=2028');
  assert.equal(resolveHolidayFeedUrl('', 2028), null);
  assert.equal(resolveHolidayFeedUrl('javascript:alert(1)', 2028), null);
});

test('normalizeIsoDate pads single-digit month/day and rejects invalid dates', () => {
  assert.equal(normalizeIsoDate('2026-01-1'), '2026-01-01');
  assert.equal(normalizeIsoDate('2026-2-9'), '2026-02-09');
  assert.equal(normalizeIsoDate('2026-02-30'), null);
  assert.equal(normalizeIsoDate('invalid'), null);
});

test('parseDayoffApiHolidays extracts national holidays and cuti bersama', () => {
  const parsed = parseDayoffApiHolidays(
    [
      { tanggal: '2026-01-1', keterangan: 'Tahun Baru 2026 Masehi', is_cuti: false },
      { tanggal: '2026-03-20', keterangan: 'Cuti Bersama Idul Fitri', is_cuti: true },
      { tanggal: '2025-01-01', keterangan: 'Wrong Year', is_cuti: false },
    ],
    2026,
  );
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    date: '2026-01-01',
    name: 'Tahun Baru 2026 Masehi',
    holidayType: 'NATIONAL',
    notes: 'DayoffAPI (SKB 3 Menteri)',
  });
  assert.equal(parsed[1].holidayType, 'COLLECTIVE_LEAVE');
});

test('parseGoogleIcsHolidays keeps official Hari libur nasional and marks Cuti Bersama', () => {
  const sampleIcs = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART;VALUE=DATE:20270309',
    'SUMMARY:Cuti Bersama Idul Fitri',
    'DESCRIPTION:Hari libur nasional',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART;VALUE=DATE:20270817',
    'SUMMARY:Hari Proklamasi Kemerdekaan R.I.',
    'DESCRIPTION:Hari libur nasional',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'DTSTART;VALUE=DATE:20271231',
    'SUMMARY:Malam Tahun Baru',
    'DESCRIPTION:Perayaan',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const parsed = parseGoogleIcsHolidays(sampleIcs, new Set([2027]));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].holidayType, 'COLLECTIVE_LEAVE');
  assert.equal(parsed[1].date, '2027-08-17');
  assert.equal(parsed[1].holidayType, 'NATIONAL');
});

test('mergeHolidayFeeds prefers earlier layers per date and fills future years cleanly', () => {
  const nager = parseNagerDateHolidays(
    [{ date: '2028-08-17', localName: 'Hari Kemerdekaan RI', name: 'Independence Day' }],
    2028,
  );
  const merged = mergeHolidayFeeds(
    [{ date: '2026-08-17', name: 'SKB Hari Kemerdekaan', holidayType: 'NATIONAL', notes: 'DayoffAPI' }],
    [{ date: '2026-08-17', name: 'Google Dup', holidayType: 'NATIONAL', notes: 'Google' }],
    nager,
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].name, 'SKB Hari Kemerdekaan');
  assert.equal(merged[1].date, '2028-08-17');
});
