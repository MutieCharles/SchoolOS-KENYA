import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApiApp } from '../app.ts';
import { store } from '../store.ts';

process.env.NODE_ENV = 'test';
process.env.VERCEL_ENV = 'development';
process.env.ENABLE_DEMO_AUTH = 'true';

test('class and guardian access is enforced across reads, writes, and shared workflows', async (t) => {
  store.resetDemoState();
  const teacher = store.state.users.find((user) => user.id === 'u-a-teacher')!;
  const parent = store.state.users.find((user) => user.id === 'u-a-parent')!;
  const secondParent = { ...parent, id: 'u-a-parent-2', fullName: 'Second guardian', linkedLearnerIds: ['lrn-a-002'] };
  store.state.users.push(secondParent);
  const secondLearner = store.state.learners.find((learner) => learner.id === 'lrn-a-002')!;
  secondLearner.guardians[0].accountUserId = secondParent.id;
  const firstLearner = store.state.learners.find((learner) => learner.id === 'lrn-a-001')!;
  secondParent.linkedLearnerIds.push(firstLearner.id);
  firstLearner.guardians.push({ ...firstLearner.guardians[0], guardianId: 'grd-a-second-parent', accountUserId: secondParent.id });
  const otherClassLearner = store.state.learners.find((learner) => learner.id === 'lrn-a-004')!;
  assert.ok(otherClassLearner && !teacher.assignedClassIds.includes(otherClassLearner.classId));

  const assignedAssessment = store.state.assessments.find((assessment) => assessment.id === 'asm-a-001')!;
  const otherAssessment = { ...assignedAssessment, id: 'asm-a-other', classId: otherClassLearner.classId, className: otherClassLearner.className };
  store.state.assessments.push(otherAssessment);
  store.state.assessmentResults.push({ ...store.state.assessmentResults[0], id: 'res-a-other', assessmentId: otherAssessment.id, learnerId: otherClassLearner.id });
  const assignedRegister = store.state.registers.find((register) => register.id === 'reg-a-g8e-am')!;
  assignedRegister.events.push({ ...assignedRegister.events[0], id: 'legacy-other-class-event', learnerId: otherClassLearner.id });
  store.state.messageDeliveries.push(
    { ...store.state.messageDeliveries[0], id: 'other-parent-message', learnerId: secondLearner.id, recipientGuardianId: secondLearner.guardians[0].guardianId },
    { ...store.state.messageDeliveries[0], id: 'unattributed-message', learnerId: undefined, recipientGuardianId: undefined },
  );

  const server = createApiApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  async function login(userId: string): Promise<string> {
    const response = await fetch(`${base}/api/v1/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId }) });
    assert.equal(response.status, 200);
    return (await response.json()).token;
  }
  async function request(token: string | null, path: string, body?: unknown) {
    return fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  const teacherToken = await login(teacher.id);
  const principalToken = await login('u-a-principal');
  const otherTenantToken = await login('u-b-principal');
  const parentToken = await login(parent.id);
  const secondParentToken = await login(secondParent.id);
  const bursarToken = await login('u-a-bursar');
  const deskToken = await login('u-a-soc');

  await t.test('learner details and overviews respect assigned classes and tenant boundaries', async () => {
    assert.equal((await request(null, `/api/v1/learners/${firstLearner.id}`)).status, 401);
    assert.equal((await request(teacherToken, `/api/v1/learners/${firstLearner.id}`)).status, 200);
    assert.equal((await request(teacherToken, `/api/v1/learners/${otherClassLearner.id}`)).status, 404);
    assert.equal((await request(otherTenantToken, `/api/v1/learners/${firstLearner.id}`)).status, 404);
    assert.equal((await request(principalToken, `/api/v1/learners/${otherClassLearner.id}`)).status, 200);
    const learners = await (await request(teacherToken, '/api/v1/learners')).json();
    assert.ok(learners.items.every((item: { classId: string }) => teacher.assignedClassIds.includes(item.classId)));
    assert.ok(learners.classes.every((item: { id: string }) => teacher.assignedClassIds.includes(item.id)));
    const attendance = await (await request(teacherToken, '/api/v1/attendance/overview')).json();
    assert.ok(attendance.classes.length > 0);
    for (const item of [...attendance.classes.map((item: { id: string }) => ({ classId: item.id })), ...attendance.registers, ...attendance.subjectAttendance, ...attendance.assessments, ...attendance.termHeatmap]) {
      assert.ok(teacher.assignedClassIds.includes(item.classId));
    }
    assert.ok(attendance.exceptions.every((item: { registerId: string }) => attendance.registers.some((register: { id: string }) => register.id === item.registerId)));
    assert.ok(!attendance.registers.some((register: { events: Array<{ id: string }> }) => register.events.some((event) => event.id === 'legacy-other-class-event')));
    const principalAttendance = await (await request(principalToken, '/api/v1/attendance/overview')).json();
    assert.ok(principalAttendance.registers.some((register: { events: Array<{ id: string }> }) => register.events.some((event) => event.id === 'legacy-other-class-event')));
    const exam = await (await request(teacherToken, '/api/v1/exams/overview')).json();
    assert.ok(exam.assessments.some((item: { id: string }) => item.id === assignedAssessment.id));
    assert.ok(!exam.assessments.some((item: { id: string }) => item.id === otherAssessment.id));
    assert.ok(!exam.results.some((item: { id: string }) => item.id === 'res-a-other'));
    assert.deepEqual(exam.academicTransitions, []);
    const reports = await (await request(teacherToken, '/api/v1/reports/overview')).json();
    assert.ok(!reports.results.some((item: { id: string }) => item.id === 'res-a-other'));
    const dashboard = await (await request(teacherToken, '/api/v1/dashboard/summary')).json();
    assert.equal(dashboard.stats.classCount, teacher.assignedClassIds.length);
    assert.equal(dashboard.stats.assessmentCount, 2);
    assert.equal(dashboard.stats.missingRegisters, 0);
    assert.equal((await request(teacherToken, '/api/v1/access/overview')).status, 403);
    assert.equal((await request(parentToken, '/api/v1/access/overview')).status, 403);
    assert.equal((await request(principalToken, '/api/v1/access/overview')).status, 200);
    const schoolIds = teacher.schoolIds;
    teacher.schoolIds = [];
    assert.equal((await request(teacherToken, `/api/v1/learners/${firstLearner.id}`)).status, 404);
    assert.deepEqual((await (await request(teacherToken, '/api/v1/learners')).json()).items, []);
    teacher.schoolIds = schoolIds;
  });

  await t.test('writes reject cross-class learners before any batch side effect', async () => {
    const beforeEvents = store.state.registers.find((register) => register.id === 'reg-a-g8e-am')!.events.length;
    const deniedEvent = await request(teacherToken, '/api/v1/attendance/registers/reg-a-g8e-am/events', { learnerId: otherClassLearner.id, code: 'PRESENT' });
    assert.equal(deniedEvent.status, 404);
    assert.equal(store.state.registers.find((register) => register.id === 'reg-a-g8e-am')!.events.length, beforeEvents);
    const allowedEvent = await request(teacherToken, '/api/v1/attendance/registers/reg-a-g8e-am/events', { learnerId: firstLearner.id, code: 'PRESENT' });
    assert.equal(allowedEvent.status, 200);
    assert.ok(!(await allowedEvent.json()).events.some((event: { id: string }) => event.id === 'legacy-other-class-event'));
    assert.equal((await request(teacherToken, '/api/v1/attendance/registers', { classId: otherClassLearner.classId, sessionDate: '2026-11-28', sessionCode: 'MORNING' })).status, 403);
    const beforeSubjects = JSON.stringify(store.state.subjectAttendance);
    const badBatch = { classId: firstLearner.classId, subjectCode: 'MAT-08', subjectName: 'Math', sessionDate: '2026-11-30', entries: [{ learnerId: firstLearner.id, status: 'PRESENT' }, { learnerId: otherClassLearner.id, status: 'PRESENT' }] };
    assert.equal((await request(teacherToken, '/api/v1/attendance/subject-events', badBatch)).status, 404);
    assert.equal(JSON.stringify(store.state.subjectAttendance), beforeSubjects);
    assert.equal((await request(teacherToken, '/api/v1/attendance/subject-events', { ...badBatch, entries: [badBatch.entries[0]] })).status, 201);
    const beforeResults = JSON.stringify(store.state.assessmentResults);
    const marks = { assessmentId: assignedAssessment.id, entries: [{ learnerId: firstLearner.id, score: 80 }, { learnerId: otherClassLearner.id, score: 90 }] };
    assert.equal((await request(teacherToken, '/api/v1/exams/results/batch', marks)).status, 404);
    assert.equal(JSON.stringify(store.state.assessmentResults), beforeResults);
    assert.equal((await request(teacherToken, '/api/v1/exams/results', { assessmentId: otherAssessment.id, learnerId: otherClassLearner.id, score: 80 })).status, 404);
    assert.equal((await request(teacherToken, '/api/v1/exams/results', { assessmentId: assignedAssessment.id, learnerId: firstLearner.id, score: 80 })).status, 201);
  });

  await t.test('guardian data requires a current verified account link and message ownership', async () => {
    const portal = await (await request(parentToken, '/api/v1/parent/portal')).json();
    assert.deepEqual(portal.linkedLearnerIds, [firstLearner.id]);
    assert.ok(portal.deliveries.some((item: { id: string }) => item.id === 'msg-a-001'));
    assert.ok(!portal.deliveries.some((item: { id: string }) => ['other-parent-message', 'unattributed-message'].includes(item.id)));
    assert.ok(!portal.queueTickets.some((item: { id: string }) => item.id === 'qt-a-001'));
    assert.equal((await request(parentToken, `/api/v1/learners/${secondLearner.id}`)).status, 403);
    const secondPortal = await (await request(secondParentToken, '/api/v1/parent/portal')).json();
    assert.ok(secondPortal.deliveries.some((item: { id: string }) => item.id === 'other-parent-message'));
    assert.ok(!secondPortal.deliveries.some((item: { id: string }) => item.id === 'msg-a-001'));
    const malicious = await request(principalToken, '/api/v1/comms/dispatch', { learnerId: firstLearner.id, templateCode: 'FEE_STATEMENT_NOTICE_V2', recipientGuardianId: 'grd-a-second-parent' });
    assert.equal(malicious.status, 400);
    const delivered = await request(principalToken, '/api/v1/comms/dispatch', { learnerId: firstLearner.id, templateCode: 'FEE_STATEMENT_NOTICE_V2' });
    assert.equal(delivered.status, 201);
    const newMessage = await delivered.json();
    assert.equal(newMessage.recipientGuardianId, 'grd-a-001');
    const refreshedFirst = await (await request(parentToken, '/api/v1/parent/portal')).json();
    const refreshedSecond = await (await request(secondParentToken, '/api/v1/parent/portal')).json();
    assert.ok(refreshedFirst.deliveries.some((item: { id: string }) => item.id === newMessage.id));
    assert.ok(!refreshedSecond.deliveries.some((item: { id: string }) => item.id === newMessage.id));
  });

  await t.test('guardian bookings are owned; staff queue operations require their assigned service point', async () => {
    assert.equal((await request(parentToken, '/api/v1/queues/tickets')).status, 403);
    assert.equal((await request(parentToken, '/api/v1/queues/tickets/qt-a-003/events', { nextState: 'CALLED' })).status, 403);
    assert.equal((await request(parentToken, '/api/v1/queues/tickets', { servicePointId: 'sp-a-bur', ownerUserId: secondParent.id })).status, 400);
    assert.equal((await request(parentToken, '/api/v1/queues/tickets', { servicePointId: 'sp-b-bur' })).status, 404);
    const created = await request(parentToken, '/api/v1/queues/tickets', { servicePointId: 'sp-a-bur', visitReason: 'Appointment' });
    assert.equal(created.status, 201);
    const ticket = await created.json();
    assert.equal(ticket.priority, 'APPOINTMENT');
    assert.equal(ticket.staffInternalNote, undefined);
    const portal = await (await request(parentToken, '/api/v1/parent/portal')).json();
    const secondPortal = await (await request(secondParentToken, '/api/v1/parent/portal')).json();
    assert.ok(portal.queueTickets.some((item: { id: string }) => item.id === ticket.id));
    assert.ok(!secondPortal.queueTickets.some((item: { id: string }) => item.id === ticket.id));
    assert.equal((await request(parentToken, `/api/v1/queues/tickets/${ticket.id}/events`, { nextState: 'CALLED' })).status, 403);
    const bursarQueue = await (await request(bursarToken, '/api/v1/queues/tickets')).json();
    assert.ok(bursarQueue.tickets.every((item: { servicePointId: string }) => item.servicePointId === 'sp-a-bur'));
    assert.equal((await request(bursarToken, '/api/v1/queues/tickets/qt-a-003/events', { nextState: 'CALLED' })).status, 404);
    assert.equal((await request(deskToken, '/api/v1/queues/tickets/qt-a-003/events', { nextState: 'CALLED' })).status, 200);
    assert.equal((await request(bursarToken, `/api/v1/queues/tickets/${ticket.id}/events`, { nextState: 'CALLED' })).status, 200);
    assert.equal((await request(teacherToken, `/api/v1/access/guardians/${firstLearner.id}/grd-a-001/verify`, { authorityStatus: 'REVOKED', evidenceRef: 'review' })).status, 403);
    assert.equal((await request(principalToken, `/api/v1/access/guardians/${firstLearner.id}/grd-a-001/verify`, { authorityStatus: 'REVOKED', evidenceRef: 'review' })).status, 200);
    const revokedPortal = await (await request(parentToken, '/api/v1/parent/portal')).json();
    assert.deepEqual(revokedPortal.learners, []);
    assert.deepEqual(revokedPortal.deliveries, []);
    assert.deepEqual(revokedPortal.queueTickets, []);
    assert.equal((await request(parentToken, '/api/v1/queues/tickets', { servicePointId: 'sp-a-bur' })).status, 404);
    assert.equal((await request(parentToken, `/api/v1/learners/${firstLearner.id}`)).status, 403);
  });
});
