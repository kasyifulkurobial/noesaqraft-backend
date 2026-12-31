import test from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';

test('Nusa ERP Calendar Module — E2E API & Activity Sync Suite', async (t) => {
  let headers = {};
  let singleId = '';
  let seriesIds = [];
  let createdContactId = '';
  let createdActivityId = '';
  let syncedCalId = '';

  t.after(async () => {
    for (const id of [singleId, syncedCalId, ...seriesIds].filter(Boolean)) {
      await fetch(`${BASE_URL}/calendar/events/${id}?scope=ALL_EVENTS`, { method: 'DELETE', headers }).catch(() => {});
    }
    if (createdActivityId) {
      await fetch(`${BASE_URL}/activities/${createdActivityId}/cancel`, { method: 'POST', headers }).catch(() => {});
    }
    if (createdContactId) {
      await fetch(`${BASE_URL}/contacts/${createdContactId}/archive`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'E2E cleanup' }),
      }).catch(() => {});
    }
  });

  await t.test('1. Rejects unauthenticated request', async () => {
    const res = await fetch(`${BASE_URL}/calendar/events`);
    assert.equal(res.status, 401);
  });

  await t.test('2. Authenticates and verifies Calendar seeded alarms & types', async () => {
    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }),
    });
    assert.equal(loginRes.status, 200);
    const login = await loginRes.json();
    headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${login.token}`,
      Cookie: `nusa_session=${login.token}`,
      'x-company-id': login.session.activeCompany.id,
    };

    const [alarmsRes, typesRes] = await Promise.all([
      fetch(`${BASE_URL}/calendar/alarms`, { headers }),
      fetch(`${BASE_URL}/calendar/types`, { headers }),
    ]);
    assert.equal(alarmsRes.status, 200);
    assert.equal(typesRes.status, 200);
    const alarms = await alarmsRes.json();
    const types = await typesRes.json();
    assert.ok(alarms.length >= 4, 'Default reminders should auto-seed');
    assert.ok(types.length >= 5, 'Default meeting types should auto-seed');
  });

  await t.test('3. Create single meeting with Discuss room and RSVP toggle', async () => {
    const createRes = await fetch(`${BASE_URL}/calendar/events`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'E2E Calendar Sync Check',
        start: '2027-02-10T09:00:00.000Z',
        stop: '2027-02-10T10:30:00.000Z',
        location: 'Room A',
        videocallSource: 'DISCUSS',
        privacy: 'PUBLIC',
        showAs: 'BUSY',
      }),
    });
    assert.equal(createRes.status, 201);
    const ev = await createRes.json();
    singleId = ev.id;
    assert.equal(ev.duration, 1.5);
    assert.ok(ev.videocallLocation?.startsWith('/calendar/join/'));
    assert.equal(ev.acceptedCount, 1);

    const rsvpRes = await fetch(`${BASE_URL}/calendar/events/${singleId}/rsvp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ state: 'TENTATIVE' }),
    });
    assert.equal(rsvpRes.status, 201);
    const rsvpData = await rsvpRes.json();
    assert.equal(rsvpData.currentAttendeeState, 'TENTATIVE');
    assert.equal(rsvpData.tentativeCount, 1);
  });

  await t.test('4. Create recurring series, update FUTURE_EVENTS, and delete ALL_EVENTS', async () => {
    const createRes = await fetch(`${BASE_URL}/calendar/events`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'E2E Weekly Standup',
        start: '2027-03-01T08:00:00.000Z', // Monday
        stop: '2027-03-01T08:30:00.000Z',
        recurrency: true,
        rruleType: 'WEEKLY',
        interval: 1,
        mon: true,
        wed: true,
        endType: 'COUNT',
        count: 3,
      }),
    });
    assert.equal(createRes.status, 201);
    const first = await createRes.json();
    assert.equal(first.recurrency, true);
    assert.ok(first.recurrenceId);

    const listRes = await fetch(`${BASE_URL}/calendar/events?search=E2E%20Weekly%20Standup&startFrom=2027-02-28T00:00:00Z&startTo=2027-03-15T00:00:00Z`, { headers });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.data.length, 3);
    seriesIds = listData.data.map((x) => x.id);

    const patchRes = await fetch(`${BASE_URL}/calendar/events/${seriesIds[1]}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        location: 'Updated Boardroom',
        recurrenceUpdate: 'FUTURE_EVENTS',
      }),
    });
    assert.equal(patchRes.status, 200);

    const delRes = await fetch(`${BASE_URL}/calendar/events/${seriesIds[0]}?scope=ALL_EVENTS`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.deleted, 3);
    seriesIds = [];
  });

  await t.test('5. Meeting Activity auto-creates linked CalendarEvent and increments Contact related-summary', async () => {
    const contactRes = await fetch(`${BASE_URL}/contacts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'E2E Calendar Partner', type: 'COMPANY', isCustomer: true }),
    });
    assert.equal(contactRes.status, 201);
    const contact = await contactRes.json();
    createdContactId = contact.id;

    const typesRes = await fetch(`${BASE_URL}/activities/types`, { headers });
    const types = await typesRes.json();
    const meetingType = types.find((x) => x.category === 'MEETING' || x.name.toLowerCase() === 'meeting');
    assert.ok(meetingType, 'Meeting activity type must exist');

    const actRes = await fetch(`${BASE_URL}/activities`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        documentType: 'CONTACT',
        documentId: createdContactId,
        documentNumber: contact.name,
        activityTypeId: meetingType.id,
        summary: 'E2E Sync Discovery Call',
        dueDate: '2027-04-12',
      }),
    });
    assert.equal(actRes.status, 201);
    const act = await actRes.json();
    createdActivityId = act.id;
    assert.ok(act.calendarEventId, 'Meeting activity should auto-create linked CalendarEvent');
    syncedCalId = act.calendarEventId;

    const sumRes = await fetch(`${BASE_URL}/calendar/related-summary?contactId=${createdContactId}`, { headers });
    assert.equal(sumRes.status, 200);
    const sum = await sumRes.json();
    assert.equal(sum.total, 1);
  });

  await t.test('6. Dynamically syncs live Indonesia Public Holidays & supports CRUD', async () => {
    const syncRes = await fetch(`${BASE_URL}/calendar/holidays/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ years: [2026, 2027, 2028] }),
    });
    assert.equal(syncRes.status, 201);
    const syncBody = await syncRes.json();
    assert.equal(typeof syncBody.total, 'number');

    const holRes = await fetch(`${BASE_URL}/calendar/holidays`, { headers });
    assert.equal(holRes.status, 200);
    const holidays = await holRes.json();
    assert.ok(holidays.length >= 40, 'Synced Indonesia holidays (2026-2028) should be loaded');
    assert.ok(holidays.some((h) => h.date === '2026-08-17' && h.holidayType === 'NATIONAL'));
    assert.ok(holidays.some((h) => h.date === '2027-01-01' && h.holidayType === 'NATIONAL'));
    assert.ok(holidays.some((h) => h.date === '2028-08-17' && h.holidayType === 'NATIONAL'));
    assert.ok(holidays.some((h) => h.holidayType === 'COLLECTIVE_LEAVE'));

    const createRes = await fetch(`${BASE_URL}/calendar/holidays`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'E2E Company Retreat Day',
        date: '2027-07-01',
        holidayType: 'COMPANY',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const delRes = await fetch(`${BASE_URL}/calendar/holidays/${created.id}`, { method: 'DELETE', headers });
    assert.equal(delRes.status, 200);
  });
});
