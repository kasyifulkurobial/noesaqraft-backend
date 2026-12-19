// Service Projects (Odoo 19 Audit Gelombang 1) E2E Suite
//   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public \
//   API_URL=http://127.0.0.1:4100/api/v1 node --test test/projects.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('projects.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
// Unique past dates in Jakarta-safe range so reruns never collide on the 24h cap
const baseDayMs = Date.UTC(2024, 2, 1) + (Math.floor(Date.now() / 1000) % 500) * 864e5;
const isoDay = (offsetDays = 0) => new Date(baseDayMs + offsetDays * 864e5).toISOString().slice(0, 10);
const DAY1 = isoDay(0);
const DAY2 = isoDay(1);
const jakartaToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const futureDay = () => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const ok = (r, msg) => assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const hashPassword = (password) => {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${pbkdf2Sync(password, salt, 100_000, 64, 'sha512').toString('hex')}`;
};

test('Service Projects Gelombang 1 — E2E & Security Suite', async (t) => {
  const ctx = { projectIds: [], userIds: [], roleIds: [], contactIds: [], salesOrderIds: [], productIds: [] };
  const A = () => ({ token: ctx.admin });

  t.after(async () => {
    const step = async (fn) => {
      try {
        await fn();
      } catch (err) {
        console.warn('[projects.e2e cleanup]', String(err?.message || err).split('\n').pop());
      }
    };
    await step(() => prisma.projectTimeEntry.deleteMany({ where: { projectId: { in: ctx.projectIds } } }));
    await step(() => prisma.projectTask.deleteMany({ where: { projectId: { in: ctx.projectIds } } }));
    await step(() => prisma.projectMilestone.deleteMany({ where: { projectId: { in: ctx.projectIds } } }));
    await step(() => prisma.project.deleteMany({ where: { id: { in: ctx.projectIds } } }));
    await step(() => prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: ctx.salesOrderIds } } }));
    await step(() => prisma.salesOrder.deleteMany({ where: { id: { in: ctx.salesOrderIds } } }));
    await step(() => prisma.product.deleteMany({ where: { id: { in: ctx.productIds } } }));
    await step(() => prisma.contact.deleteMany({ where: { id: { in: ctx.contactIds } } }));
    if (ctx.userIds.length) {
      await step(() => prisma.chatterMessage.deleteMany({ where: { authorId: { in: ctx.userIds } } }));
      await step(() => prisma.auditLog.deleteMany({ where: { userId: { in: ctx.userIds } } }));
      await step(() => prisma.session.deleteMany({ where: { userId: { in: ctx.userIds } } }));
      await step(() => prisma.membership.deleteMany({ where: { userId: { in: ctx.userIds } } }));
      await step(() => prisma.user.deleteMany({ where: { id: { in: ctx.userIds } } }));
    }
    if (ctx.roleIds.length) {
      await step(() => prisma.rolePermission.deleteMany({ where: { roleId: { in: ctx.roleIds } } }));
      await step(() => prisma.role.deleteMany({ where: { id: { in: ctx.roleIds } } }));
    }
    await prisma.$disconnect();
  });

  async function makeUser(slug, permCodes) {
    const email = `prj-${slug}-${TAG.toLowerCase()}@contoh.test`;
    const password = `PrjPass123!`;
    const role = await prisma.role.create({ data: { tenantId: ctx.tenantId, code: `prj_${slug}_${TAG.toLowerCase()}`, name: `PRJ ${slug} ${TAG}` } });
    ctx.roleIds.push(role.id);
    if (permCodes.length > 0) {
      const perms = await prisma.permission.findMany({ where: { tenantId: ctx.tenantId, code: { in: permCodes } } });
      assert.equal(perms.length, permCodes.length, `Missing permissions for ${slug}: ${permCodes.join(', ')}`);
      await prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
    }
    const user = await prisma.user.create({ data: { tenantId: ctx.tenantId, email, fullName: `PRJ ${slug} ${TAG}`, passwordHash: hashPassword(password), isActive: true } });
    ctx.userIds.push(user.id);
    const membership = await prisma.membership.create({ data: { tenantId: ctx.tenantId, userId: user.id, companyId: ctx.hqId, isActive: true } });
    await prisma.membershipRole.create({ data: { membershipId: membership.id, roleId: role.id } });
    const login = await api('POST', '/auth/login', { body: { email, password } });
    ok(login, `login ${slug}`);
    return { id: user.id, token: login.data.token, email };
  }

  await t.test('01. Unauthenticated requests are rejected (401)', async () => {
    const fake = randomUUID();
    const checks = [
      ['GET', '/projects'],
      ['POST', '/projects'],
      ['DELETE', `/projects/${fake}`],
      ['DELETE', `/projects/milestones/${fake}`],
      ['DELETE', `/projects/tasks/${fake}`],
      ['PUT', `/projects/time-entries/${fake}`],
      ['POST', `/projects/time-entries/${fake}/submit`],
      ['DELETE', `/projects/time-entries/${fake}`],
      ['GET', `/projects/integrations/sales-orders/${fake}`],
    ];
    for (const [m, p] of checks) {
      assert.equal((await api(m, p)).status, 401, `${m} ${p}`);
    }
  });

  await t.test('02. Setup modules, isolated users, customer and sales order', async () => {
    const admin = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(admin, 'admin login');
    ctx.admin = admin.data.token;
    ctx.adminId = admin.data.session.user.id;
    ctx.tenantId = admin.data.session.tenant.id;
    ctx.hqId = admin.data.session.activeCompany.id;

    const staff = await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } });
    ok(staff, 'staff login');
    ctx.jktId = staff.data.session.activeCompany.id;
    ctx.staffId = staff.data.session.user.id;

    const adminJkt = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(adminJkt, 'adminJkt login');
    ok(await api('POST', '/auth/switch-company', { token: adminJkt.data.token, body: { companyId: ctx.jktId } }), 'switch to JKT01');
    ctx.adminJkt = adminJkt.data.token;

    for (const modId of ['contacts', 'products', 'sales', 'invoicing', 'service-projects']) {
      ok(await api('POST', `/modules/${modId}/install`, A()), `install ${modId}`);
    }

    // Ensure permissions seeded cleanly in test DB
    ctx.reader = await makeUser('reader', ['projects.read']);
    ctx.noProj = await makeUser('noproj', ['contacts.read']);
    ctx.worker1 = await makeUser('worker1', ['projects.read', 'projects.tasks.update', 'projects.time.log']);
    ctx.worker2 = await makeUser('worker2', ['projects.read', 'projects.tasks.update', 'projects.time.log']);
    ctx.approver = await makeUser('approver', ['projects.read', 'projects.time.approve']);

    const c1 = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hqId, type: 'COMPANY', name: `PT Proyek Uji ${TAG}`, isCustomer: true } });
    const c2 = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hqId, type: 'PERSON', name: `Pelanggan Lain ${TAG}`, isCustomer: true } });
    const cJkt = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.jktId, type: 'PERSON', name: `Pelanggan JKT ${TAG}`, isCustomer: true } });
    ctx.customer = c1.id;
    ctx.otherCustomer = c2.id;
    ctx.jktCustomer = cJkt.id;
    ctx.contactIds.push(c1.id, c2.id, cJkt.id);

    const uoms = await prisma.uom.findMany({ where: { tenantId: ctx.tenantId } });
    const svcUom = (uoms.find((u) => u.symbol === 'service') || uoms[0]).id;
    const prod = await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hqId, name: `Jasa Audit ${TAG}`, internalReference: `JPRJ-${TAG}`, productType: 'SERVICE', baseUomId: svcUom, salePrice: 1000000, canBeSold: true } });
    ctx.productIds.push(prod.id);

    const so = await api('POST', '/sales/orders', {
      ...A(),
      body: {
        customerId: ctx.customer,
        lines: [{ lineType: 'PRODUCT', productId: prod.id, description: 'Jasa implementasi', quantity: 1, uomId: svcUom, unitPrice: 1000000 }],
      },
    });
    ok(so, 'create sales order');
    ctx.salesOrder = so.data.id;
    ctx.salesOrderIds.push(so.data.id);
  });

  await t.test('03. Manifest navigation groups My Tasks and All Tasks', async () => {
    const nav = await api('GET', '/modules/navigation', A());
    ok(nav, 'get navigation');
    const items = Array.isArray(nav.data) ? nav.data : nav.data.data || [];
    const group = items.find((i) => i.id === 'projects-tasks-group');
    assert.ok(group, 'projects-tasks-group must exist in navigation');
    assert.equal(group.path, '/projects/tasks');
    const childPaths = (group.children ?? []).map((c) => c.path);
    assert.ok(childPaths.includes('/projects/tasks'), 'must include My Tasks');
    assert.ok(childPaths.includes('/projects/all-tasks'), 'must include All Tasks');
    const allTasksItem = group.children.find((c) => c.path === '/projects/all-tasks');
    assert.deepEqual(allTasksItem.permissions, ['projects.manage']);
  });

  await t.test('04. Project CRUD, Jakarta sequence year, validation, salesOrderId filter, delete lifecycle', async () => {
    const badDates = await api('POST', '/projects', { ...A(), body: { customerId: ctx.customer, title: 'Bad Dates', startDate: '2026-11-10', dueDate: '2026-11-01' } });
    assert.equal(badDates.status, 400, 'dueDate before startDate must fail');

    const badSo = await api('POST', '/projects', { ...A(), body: { customerId: ctx.otherCustomer, title: 'Wrong Customer SO', salesOrderId: ctx.salesOrder } });
    assert.equal(badSo.status, 400, 'SO of another customer must fail');

    const badCompany = await api('POST', '/projects', { ...A(), body: { customerId: ctx.jktCustomer, title: 'Other Company' } });
    assert.equal(badCompany.status, 400, 'customer of another company must fail');

    const badOwner = await api('POST', '/projects', { ...A(), body: { customerId: ctx.customer, title: 'Bad Owner', ownerId: ctx.staffId } });
    assert.equal(badOwner.status, 400, 'owner outside active company must fail');

    const pDraftRes = await api('POST', '/projects', { ...A(), body: { customerId: ctx.customer, title: `Proyek Draft ${TAG}`, startDate: '2026-10-01', dueDate: '2026-10-31' } });
    ok(pDraftRes, 'create draft project');
    ctx.projectIds.push(pDraftRes.data.id);
    const jakartaYear = jakartaToday().slice(0, 4);
    assert.match(pDraftRes.data.number, new RegExp(`^PRJ\\/${jakartaYear}\\/\\d{5}$`));

    // Delete draft project works
    const delDraft = await api('DELETE', `/projects/${pDraftRes.data.id}`, A());
    ok(delDraft, 'delete draft project');
    assert.equal(delDraft.data.deleted, true);
    assert.equal((await api('GET', `/projects/${pDraftRes.data.id}`, A())).status, 404);

    // Create active project linked to SO
    const pRes = await api('POST', '/projects', { ...A(), body: { customerId: ctx.customer, title: `Implementasi ERP ${TAG}`, ownerId: ctx.adminId, salesOrderId: ctx.salesOrder, startDate: '2026-10-01', dueDate: '2026-12-31' } });
    ok(pRes, 'create main project');
    ctx.projectIds.push(pRes.data.id);
    let project = pRes.data;
    assert.equal(project.invoiceCount, 0);
    assert.equal(project.billableMinutes, 0);
    assert.equal(project.nonBillableMinutes, 0);

    // Optimistic locking conflict
    assert.equal((await api('PUT', `/projects/${project.id}`, { ...A(), body: { customerId: ctx.customer, title: 'Stale', version: project.version + 99 } })).status, 409);

    project = (await api('PUT', `/projects/${project.id}`, { ...A(), body: { customerId: ctx.customer, title: project.title, status: 'ACTIVE', ownerId: ctx.adminId, salesOrderId: ctx.salesOrder, version: project.version } })).data;
    assert.equal(project.status, 'ACTIVE');
    ctx.projectId = project.id;

    // Active project cannot be deleted
    assert.equal((await api('DELETE', `/projects/${ctx.projectId}`, A())).status, 400, 'active project delete blocked');

    // salesOrderId filter & smart buttons
    const filtered = await api('GET', `/projects?salesOrderId=${ctx.salesOrder}`, A());
    ok(filtered, 'filter by salesOrderId');
    assert.equal(filtered.data.items.length, 1);
    assert.equal(filtered.data.items[0].id, ctx.projectId);

    const soCount = await api('GET', `/projects/integrations/sales-orders/${ctx.salesOrder}`, A());
    ok(soCount, 'forSalesOrder');
    assert.equal(soCount.data.count, 1);

    const cCount = await api('GET', `/projects/integrations/contacts/${ctx.customer}`, A());
    ok(cCount, 'forContact');
    assert.equal(cCount.data.count, 1);
  });

  await t.test('05. Milestones add, update, delete + cross-company protection', async () => {
    let p = (await api('POST', `/projects/${ctx.projectId}/milestones`, { ...A(), body: { name: 'Kickoff', dueDate: '2026-10-15' } })).data;
    assert.equal(p.milestones.length, 1);
    ctx.milestoneId = p.milestones[0].id;

    p = (await api('POST', `/projects/${ctx.projectId}/milestones`, { ...A(), body: { name: 'Temp MS', dueDate: '2026-11-01' } })).data;
    const tempMs = p.milestones.find((m) => m.name === 'Temp MS');
    assert.ok(tempMs);

    // Update milestone
    p = (await api('PUT', `/projects/milestones/${ctx.milestoneId}`, { ...A(), body: { name: 'Kickoff & Survey', dueDate: '2026-10-20', completed: true } })).data;
    const updated = p.milestones.find((m) => m.id === ctx.milestoneId);
    assert.equal(updated.name, 'Kickoff & Survey');
    assert.ok(updated.completedAt);

    // Cross-company rejected
    assert.equal((await api('PUT', `/projects/milestones/${tempMs.id}`, { token: ctx.adminJkt, body: { name: 'Hack' } })).status, 404);
    assert.equal((await api('DELETE', `/projects/milestones/${tempMs.id}`, { token: ctx.adminJkt })).status, 404);

    // Delete temporary milestone
    p = (await api('DELETE', `/projects/milestones/${tempMs.id}`, A())).data;
    assert.equal(p.milestones.length, 1);
  });

  await t.test('06. Tasks CRUD, My Tasks/All Tasks filters, RBAC assignee rules, delete', async () => {
    const createTask = (title, extra = {}) => api('POST', `/projects/${ctx.projectId}/tasks`, { ...A(), body: { title, ...extra } });
    // Non-manager cannot create tasks
    assert.equal((await api('POST', `/projects/${ctx.projectId}/tasks`, { token: ctx.worker1.token, body: { title: 'Denied' } })).status, 403);

    const t1 = (await createTask('Setup Server', { priority: 'HIGH', assigneeId: ctx.worker1.id, milestoneId: ctx.milestoneId })).data;
    const t2 = (await createTask('Migrasi Data', { priority: 'MEDIUM', assigneeId: ctx.worker2.id })).data;
    const t3 = (await createTask('Dokumentasi UAT', { priority: 'LOW', assigneeId: ctx.worker1.id })).data;
    const t4 = (await createTask('Task Hapus', { priority: 'LOW', assigneeId: ctx.worker1.id })).data;
    assert.ok(t1.projectNumber && t1.projectTitle, 'projectNumber/projectTitle included');
    ctx.task1 = t1;
    ctx.task2 = t2;
    ctx.task3 = t3;

    // My Tasks filter
    const mine = await api('GET', '/projects/tasks?assignee=me', { token: ctx.worker1.token });
    ok(mine, 'worker1 my tasks');
    assert.deepEqual(mine.data.map((x) => x.id).sort(), [t1.id, t3.id, t4.id].sort());

    // Search + priority + milestoneId filters
    const filtered = await api('GET', `/projects/tasks?priority=HIGH&milestoneId=${ctx.milestoneId}&search=Setup`, A());
    ok(filtered, 'filtered all tasks');
    assert.equal(filtered.data.length, 1);
    assert.equal(filtered.data[0].id, t1.id);

    // Non-assignee non-manager cannot edit or move another user's task
    assert.equal((await api('PUT', `/projects/tasks/${t2.id}`, { token: ctx.worker1.token, body: { title: 'Hijack', version: t2.version } })).status, 403);
    assert.equal((await api('POST', `/projects/tasks/${t2.id}/move`, { token: ctx.worker1.token, body: { version: t2.version, status: 'DONE', sortOrder: 0 } })).status, 403);

    // Assignee cannot reassign own task
    assert.equal((await api('PUT', `/projects/tasks/${t1.id}`, { token: ctx.worker1.token, body: { title: t1.title, assigneeId: ctx.worker2.id, version: t1.version } })).status, 403);

    // Assignee can edit own task
    const edited = await api('PUT', `/projects/tasks/${t1.id}`, { token: ctx.worker1.token, body: { title: 'Setup Server Prod', assigneeId: ctx.worker1.id, milestoneId: ctx.milestoneId, priority: 'HIGH', version: t1.version } });
    ok(edited, 'assignee edit');
    ctx.task1 = edited.data;

    // Delete task with no approved time succeeds
    ok(await api('DELETE', `/projects/tasks/${t4.id}`, A()), 'delete unused task');
    assert.equal((await api('GET', `/projects/tasks/${t4.id}`, A())).status, 404);
  });

  await t.test('07. Kanban moveTask: batch unnest reorder & concurrent moves into same column', async () => {
    // Move all 3 tasks concurrently into IN_PROGRESS at sortOrder 0
    const moves = await Promise.all([
      api('POST', `/projects/tasks/${ctx.task1.id}/move`, { ...A(), body: { version: ctx.task1.version, status: 'IN_PROGRESS', sortOrder: 0 } }),
      api('POST', `/projects/tasks/${ctx.task2.id}/move`, { ...A(), body: { version: ctx.task2.version, status: 'IN_PROGRESS', sortOrder: 0 } }),
      api('POST', `/projects/tasks/${ctx.task3.id}/move`, { ...A(), body: { version: ctx.task3.version, status: 'IN_PROGRESS', sortOrder: 0 } }),
    ]);
    for (const r of moves) ok(r, 'concurrent kanban move');

    const col = await api('GET', `/projects/${ctx.projectId}/tasks?status=IN_PROGRESS`, A());
    ok(col, 'get IN_PROGRESS column');
    assert.equal(col.data.length, 3);
    const orders = col.data.map((t) => t.sortOrder).sort((a, b) => a - b);
    assert.deepEqual(orders, [0, 1, 2], `Expected contiguous unique sortOrder [0,1,2], got ${JSON.stringify(orders)}`);

    // Update cached task1 version after move
    ctx.task1 = col.data.find((t) => t.id === ctx.task1.id);
    // Stale move rejected
    assert.equal((await api('POST', `/projects/tasks/${ctx.task1.id}/move`, { ...A(), body: { version: ctx.task1.version - 1, status: 'DONE', sortOrder: 0 } })).status, 409);
  });

  await t.test('08. Timesheets: DRAFT lifecycle, idempotency, 24h cap concurrency, self-approval block, reason, aggregation', async () => {
    // Future date blocked
    assert.equal((await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      token: ctx.worker1.token,
      body: { idempotencyKey: randomUUID(), taskId: ctx.task1.id, date: futureDay(), minutes: 60, description: 'Future entry', billable: true },
    })).status, 400, 'future date blocked');

    // Create DRAFT entry
    const draftKey = randomUUID();
    const dRes = await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      token: ctx.worker1.token,
      body: { idempotencyKey: draftKey, taskId: ctx.task1.id, date: DAY1, minutes: 90, description: 'Draft kerja awal', billable: true, status: 'DRAFT' },
    });
    ok(dRes, 'create draft time entry');
    let draft = dRes.data;
    assert.equal(draft.status, 'DRAFT');

    // Idempotency replay returns same record
    const replay = await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      token: ctx.worker1.token,
      body: { idempotencyKey: draftKey, taskId: ctx.task1.id, date: DAY1, minutes: 90, description: 'Draft kerja awal', billable: true, status: 'DRAFT' },
    });
    ok(replay, 'idempotency replay');
    assert.equal(replay.data.id, draft.id);

    // Different user reusing same idempotencyKey gets 409
    assert.equal((await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      token: ctx.worker2.token,
      body: { idempotencyKey: draftKey, date: DAY1, minutes: 30, description: 'Reuse key hack', billable: false },
    })).status, 409, 'cross-user idempotency key blocked');

    // Edit draft entry
    const editDraft = await api('PUT', `/projects/time-entries/${draft.id}`, {
      token: ctx.worker1.token,
      body: { taskId: ctx.task1.id, date: DAY1, minutes: 120, description: 'Draft sudah direvisi', billable: true, status: 'DRAFT', version: draft.version },
    });
    ok(editDraft, 'edit draft time entry');
    draft = editDraft.data;
    assert.equal(draft.minutes, 120);

    // Non-owner non-manager cannot edit draft
    assert.equal((await api('PUT', `/projects/time-entries/${draft.id}`, {
      token: ctx.worker2.token,
      body: { date: DAY1, minutes: 30, description: 'Unauthorized edit', billable: true, version: draft.version },
    })).status, 403);

    // Submit draft
    const subDraft = await api('POST', `/projects/time-entries/${draft.id}/submit`, { token: ctx.worker1.token });
    ok(subDraft, 'submit draft');
    draft = subDraft.data;
    assert.equal(draft.status, 'SUBMITTED');

    // Submitted entry cannot be edited or deleted directly
    assert.equal((await api('PUT', `/projects/time-entries/${draft.id}`, {
      token: ctx.worker1.token,
      body: { date: DAY1, minutes: 60, description: 'Edit after submit', billable: true, version: draft.version },
    })).status, 400);
    assert.equal((await api('DELETE', `/projects/time-entries/${draft.id}`, { token: ctx.worker1.token })).status, 400);

    // Self-approval blocked (give worker1 approve right temporarily? Test with admin logging + trying self-approve!)
    const adminEntry = (await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      ...A(),
      body: { idempotencyKey: randomUUID(), taskId: ctx.task1.id, date: DAY1, minutes: 60, description: 'Review arsitektur', billable: false, status: 'SUBMITTED' },
    })).data;
    assert.equal((await api('POST', `/projects/time-entries/${adminEntry.id}/status`, {
      ...A(),
      body: { version: adminEntry.version, status: 'APPROVED' },
    })).status, 403, 'self-approval must be blocked');

    // Approver rejects adminEntry with reason -> check audit log
    const rej = await api('POST', `/projects/time-entries/${adminEntry.id}/status`, {
      token: ctx.approver.token,
      body: { version: adminEntry.version, status: 'REJECTED', reason: 'Kurang detail pekerjaan' },
    });
    ok(rej, 'reject with reason');
    assert.equal(rej.data.status, 'REJECTED');
    const rejAudit = await prisma.auditLog.findFirst({ where: { entityId: adminEntry.id, action: 'project.time.rejected' }, orderBy: { timestamp: 'desc' } });
    assert.ok(rejAudit && JSON.stringify(rejAudit.payload).includes('Kurang detail pekerjaan'), 'rejection reason logged in audit');

    // Rejected entry can be deleted by owner
    ok(await api('DELETE', `/projects/time-entries/${adminEntry.id}`, A()), 'delete rejected entry');

    // Approve worker1 entry -> task with approved time cannot be deleted
    const app = await api('POST', `/projects/time-entries/${draft.id}/status`, {
      token: ctx.approver.token,
      body: { version: draft.version, status: 'APPROVED' },
    });
    ok(app, 'approve worker1 entry');
    assert.equal((await api('DELETE', `/projects/tasks/${ctx.task1.id}`, A())).status, 400, 'task with approved time cannot be deleted');

    // Log a non-billable entry for worker1 on DAY1 (60 min)
    ok(await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      token: ctx.worker1.token,
      body: { idempotencyKey: randomUUID(), taskId: ctx.task1.id, date: DAY1, minutes: 60, description: 'Rapat internal', billable: false, status: 'SUBMITTED' },
    }), 'non-billable entry');

    // Verify ProjectDetailDto SQL aggregations (billable=120, nonBillable=60, logged=180, approved=120)
    const pDetail = (await api('GET', `/projects/${ctx.projectId}`, A())).data;
    assert.equal(pDetail.billableMinutes, 120);
    assert.equal(pDetail.nonBillableMinutes, 60);
    assert.equal(pDetail.loggedMinutes, 180);
    assert.equal(pDetail.approvedMinutes, 120);

    // Verify task loggedMinutes aggregation
    const tDetail = (await api('GET', `/projects/tasks/${ctx.task1.id}`, A())).data;
    assert.equal(tDetail.loggedMinutes, 180);

    // Concurrent 24h daily cap check on DAY2 for worker2: 3 × 600 min = 1800 > 1440 (at most 2 succeed!)
    const race = await Promise.all([1, 2, 3].map((i) =>
      api('POST', `/projects/${ctx.projectId}/time-entries`, {
        token: ctx.worker2.token,
        body: { idempotencyKey: randomUUID(), date: DAY2, minutes: 600, description: `Cap race ${i}`, billable: true },
      }),
    ));
    const wins = race.filter((r) => r.status >= 200 && r.status < 300);
    const losses = race.filter((r) => r.status === 400);
    assert.equal(wins.length, 2, `Expected exactly 2 entries to fit 1440m cap, got ${JSON.stringify(race.map((r) => r.status))}`);
    assert.equal(losses.length, 1);

    // Filters: billable, dateFrom/dateTo, search
    const onlyBillable = await api('GET', `/projects/time-entries?projectId=${ctx.projectId}&billable=true&dateFrom=${DAY1}&dateTo=${DAY1}`, A());
    ok(onlyBillable, 'billable filter');
    assert.equal(onlyBillable.data.items.length, 1);
    assert.equal(onlyBillable.data.items[0].minutes, 120);

    const onlyNonBillable = await api('GET', `/projects/time-entries?projectId=${ctx.projectId}&billable=false&search=internal`, A());
    ok(onlyNonBillable, 'non-billable + search filter');
    assert.equal(onlyNonBillable.data.items.length, 1);

    // Non-approver only sees own entries
    const w1List = await api('GET', `/projects/time-entries?projectId=${ctx.projectId}`, { token: ctx.worker1.token });
    ok(w1List, 'worker1 list entries');
    assert.ok(w1List.data.items.every((e) => e.userId === ctx.worker1.id), 'non-approver cannot view others entries');
  });

  await t.test('09. Multi-company / IDOR isolation across JKT01', async () => {
    assert.equal((await api('GET', `/projects/${ctx.projectId}`, { token: ctx.adminJkt })).status, 404);
    assert.equal((await api('PUT', `/projects/${ctx.projectId}`, { token: ctx.adminJkt, body: { customerId: ctx.jktCustomer, title: 'IDOR', version: 1 } })).status, 404);
    assert.equal((await api('DELETE', `/projects/${ctx.projectId}`, { token: ctx.adminJkt })).status, 404);
    assert.equal((await api('GET', `/projects/tasks/${ctx.task1.id}`, { token: ctx.adminJkt })).status, 404);
    assert.equal((await api('DELETE', `/projects/tasks/${ctx.task1.id}`, { token: ctx.adminJkt })).status, 404);
    assert.equal((await api('POST', `/projects/${ctx.projectId}/time-entries`, {
      token: ctx.adminJkt,
      body: { idempotencyKey: randomUUID(), date: DAY1, minutes: 30, description: 'IDOR log', billable: true },
    })).status, 404);
    const soJkt = await api('GET', `/projects/integrations/sales-orders/${ctx.salesOrder}`, { token: ctx.adminJkt });
    ok(soJkt, 'cross-company forSalesOrder');
    assert.equal(soJkt.data.count, 0);
  });

  await t.test('10. RecordChatter access control for PROJECT and PROJECT_TASK', async () => {
    assert.equal((await api('GET', `/chatter/feed?documentType=PROJECT&documentId=${ctx.projectId}`, { token: ctx.reader.token })).status, 200);
    assert.equal((await api('GET', `/chatter/feed?documentType=PROJECT_TASK&documentId=${ctx.task1.id}`, { token: ctx.reader.token })).status, 200);
    assert.equal((await api('GET', `/chatter/feed?documentType=PROJECT&documentId=${ctx.projectId}`, { token: ctx.noProj.token })).status, 403);
    assert.equal((await api('GET', `/chatter/feed?documentType=PROJECT_TASK&documentId=${ctx.task1.id}`, { token: ctx.noProj.token })).status, 403);
  });
});
