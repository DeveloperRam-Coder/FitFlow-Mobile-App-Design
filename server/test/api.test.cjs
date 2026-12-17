const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, rmSync } = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { test } = require('node:test');

const serverRoot = path.resolve(__dirname, '..');

test('serves authenticated gym workflows with tenant isolation', async (t) => {
  const databaseName = `fitflow-api-test-${process.pid}-${Date.now()}.db`;
  const databasePath = path.join(serverRoot, 'prisma', databaseName);
  const databaseUrl = `file:./prisma/${databaseName}`;
  const port = await getFreePort();
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    JWT_SECRET: `integration-test-${randomBytes(32).toString('hex')}`,
    PORT: String(port),
    RAZORPAY_KEY_ID: '',
    RAZORPAY_KEY_SECRET: '',
    RAZORPAY_WEBHOOK_SECRET: '',
    WHATSAPP_ACCESS_TOKEN: '',
    WHATSAPP_PHONE_NUMBER_ID: '',
  };
  let server;
  let output = '';

  t.after(async () => {
    if (server && server.exitCode === null) {
      server.kill();
      await new Promise((resolve) => server.once('exit', resolve));
    }
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      const file = `${databasePath}${suffix}`;
      if (existsSync(file)) rmSync(file);
    }
  });

  execFileSync(process.execPath, [
    path.join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js'),
    'db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate',
  ], { cwd: serverRoot, env, stdio: 'pipe' });

  server = spawn(process.execPath, ['dist/main.js'], {
    cwd: serverRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { output += chunk.toString(); });
  server.stderr.on('data', (chunk) => { output += chunk.toString(); });
  const baseUrl = `http://127.0.0.1:${port}/api`;
  await waitForServer(baseUrl, server, () => output);

  const unauthenticated = await request(baseUrl, '/plans');
  assert.equal(unauthenticated.status, 401);

  const invalidRegistration = await request(baseUrl, '/auth/register', {
    method: 'POST',
    body: { gymName: 'X', ownerName: 'Owner', email: 'bad', password: 'short' },
  });
  assert.equal(invalidRegistration.status, 400);

  const owner = await register(baseUrl, 'first', {
    email: process.env.FITFLOW_AUTH_TEST_EMAIL || 'first@example.test',
    password: process.env.FITFLOW_AUTH_TEST_PASSWORD || 'test-password-123',
  });
  assert.equal((await request(baseUrl, '/auth/register', {
    method: 'POST',
    body: owner.registration,
  })).status, 409);

  const login = await request(baseUrl, '/auth/login', {
    method: 'POST',
    body: { email: owner.registration.email, password: owner.registration.password },
  });
  assert.equal(login.status, 201);
  assert.ok((await login.json()).accessToken);

  const dashboardBefore = await request(baseUrl, '/dashboard', { token: owner.token });
  assert.equal(dashboardBefore.status, 200);
  assert.equal((await dashboardBefore.json()).totalMembers, 0);

  const invalidPlan = await request(baseUrl, '/plans', {
    method: 'POST',
    token: owner.token,
    body: { name: 'X', durationDays: 0, price: -1 },
  });
  assert.equal(invalidPlan.status, 400);

  const planResponse = await request(baseUrl, '/plans', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Monthly', durationDays: 30, price: 999, description: 'Gym access' },
  });
  assert.equal(planResponse.status, 201);
  const plan = await planResponse.json();
  assert.equal(plan.price, 999);

  assert.equal((await request(baseUrl, '/plans', { token: owner.token })).status, 200);
  assert.equal((await request(baseUrl, '/plans', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Monthly', durationDays: 30, price: 999 },
  })).status, 409);
  const updatedPlanResponse = await request(baseUrl, `/plans/${plan.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { name: 'Monthly Plus', durationDays: 45, price: 1199 },
  });
  assert.equal(updatedPlanResponse.status, 200);
  const updatedPlan = await updatedPlanResponse.json();
  assert.equal(updatedPlan.name, 'Monthly Plus');
  assert.equal(updatedPlan.price, 1199);
  assert.equal((await (await request(baseUrl, `/plans/${plan.id}`, {
    method: 'DELETE',
    token: owner.token,
  })).json()).isActive, false);
  assert.equal((await (await request(baseUrl, `/plans/${plan.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { isActive: true },
  })).json()).isActive, true);

  const memberResponse = await request(baseUrl, '/members', {
    method: 'POST',
    token: owner.token,
    body: {
      fullName: 'Asha Member',
      phone: '9876543210',
      email: 'asha@example.test',
      planId: plan.id,
      paidAmount: 999,
    },
  });
  assert.equal(memberResponse.status, 201);
  let member = await memberResponse.json();
  assert.equal(member.memberships[0].plan.name, 'Monthly Plus');
  const updatedMemberResponse = await request(baseUrl, `/members/${member.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { fullName: 'Asha Updated', phone: '9876543211' },
  });
  assert.equal(updatedMemberResponse.status, 200);
  member = await updatedMemberResponse.json();
  assert.equal(member.fullName, 'Asha Updated');
  assert.equal(member.phone, '9876543211');

  const firstMembershipsResponse = await request(baseUrl, `/members/${member.id}/memberships`, {
    token: owner.token,
  });
  assert.equal(firstMembershipsResponse.status, 200);
  const firstMemberships = await firstMembershipsResponse.json();
  assert.equal(firstMemberships.length, 1);
  const renewedMembershipResponse = await request(baseUrl, `/members/${member.id}/memberships`, {
    method: 'POST',
    token: owner.token,
    body: { planId: plan.id, paidAmount: 75, paymentMethod: 'CASH' },
  });
  assert.equal(renewedMembershipResponse.status, 201);
  const renewedMembership = await renewedMembershipResponse.json();
  assert.equal(renewedMembership.planId, plan.id);
  assert.ok(new Date(renewedMembership.startDate) > new Date(firstMemberships[0].endDate));
  assert.equal((await (await request(baseUrl, `/members/${member.id}/memberships`, {
    token: owner.token,
  })).json()).length, 2);

  const adjustedEndDate = new Date(new Date(renewedMembership.endDate).getTime() + 86_400_000);
  const adjustedMembershipResponse = await request(baseUrl, `/memberships/${renewedMembership.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { endDate: adjustedEndDate.toISOString() },
  });
  assert.equal(adjustedMembershipResponse.status, 200);
  assert.equal(new Date((await adjustedMembershipResponse.json()).endDate).getTime(), adjustedEndDate.getTime());
  const cancelledMembershipResponse = await request(baseUrl, `/memberships/${renewedMembership.id}`, {
    method: 'DELETE',
    token: owner.token,
  });
  assert.equal((await cancelledMembershipResponse.json()).status, 'CANCELLED');
  const reactivatedMembershipResponse = await request(baseUrl, `/memberships/${renewedMembership.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { status: 'ACTIVE' },
  });
  assert.equal((await reactivatedMembershipResponse.json()).status, 'ACTIVE');

  const memberList = await request(baseUrl, '/members', { token: owner.token });
  assert.equal(memberList.status, 200);
  assert.equal((await memberList.json()).length, 1);
  const searchedMembers = await request(baseUrl, '/members?search=987654', { token: owner.token });
  assert.equal((await searchedMembers.json())[0].id, member.id);

  const consent = await request(baseUrl, `/members/${member.id}/whatsapp-consent`, {
    method: 'PATCH',
    token: owner.token,
    body: { enabled: true },
  });
  assert.equal((await consent.json()).whatsappConsent, true);
  const deactivatedMember = await request(baseUrl, `/members/${member.id}`, {
    method: 'DELETE',
    token: owner.token,
  });
  assert.equal(deactivatedMember.status, 200);
  const inactiveMember = await deactivatedMember.json();
  assert.equal(inactiveMember.status, 'INACTIVE');
  assert.equal(inactiveMember.whatsappConsent, false);
  assert.equal((await request(baseUrl, `/members/${member.id}/whatsapp-consent`, {
    method: 'PATCH',
    token: owner.token,
    body: { enabled: true },
  })).status, 400);
  assert.equal((await (await request(baseUrl, `/members/${member.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { status: 'ACTIVE' },
  })).json()).status, 'ACTIVE');

  const paymentResponse = await request(baseUrl, '/payments', {
    method: 'POST',
    token: owner.token,
    body: { memberId: member.id, amount: 125, method: 'CASH' },
  });
  assert.equal(paymentResponse.status, 201);
  const payment = await paymentResponse.json();
  assert.equal(payment.amount, 125);
  const updatedPayment = await request(baseUrl, `/payments/${payment.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { amount: 150, method: 'UPI' },
  });
  assert.equal((await updatedPayment.json()).amount, 150);
  const voidedPayment = await request(baseUrl, `/payments/${payment.id}`, {
    method: 'DELETE',
    token: owner.token,
  });
  assert.equal((await voidedPayment.json()).status, 'VOID');
  assert.equal((await request(baseUrl, `/payments/${payment.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { amount: 160 },
  })).status, 409);
  const payments = await request(baseUrl, '/payments', { token: owner.token });
  assert.equal((await payments.json()).length, 3);

  const checkIn = await request(baseUrl, '/attendance/check-in', {
    method: 'POST',
    token: owner.token,
    body: { memberId: member.id },
  });
  assert.equal(checkIn.status, 201);
  const attendance = await checkIn.json();
  assert.ok(attendance.id);
  const movedCheckIn = await request(baseUrl, `/attendance/${attendance.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { checkedInAt: new Date().toISOString() },
  });
  assert.equal(movedCheckIn.status, 200);
  assert.equal((await request(baseUrl, '/attendance', { token: owner.token })).status, 200);
  const attendanceDate = attendance.checkedInAt.slice(0, 10);
  const filteredAttendance = await request(baseUrl, `/attendance?date=${attendanceDate}`, {
    token: owner.token,
  });
  assert.equal((await filteredAttendance.json()).length, 1);
  assert.equal((await request(baseUrl, '/attendance?date=not-a-date', {
    token: owner.token,
  })).status, 400);
  assert.equal((await request(baseUrl, '/attendance/check-in', {
    method: 'POST',
    token: owner.token,
    body: { memberId: member.id },
  })).status, 409);
  assert.equal((await (await request(baseUrl, `/attendance/${attendance.id}`, {
    method: 'DELETE',
    token: owner.token,
  })).json()).status, 'VOID');
  const restoredCheckIn = await request(baseUrl, '/attendance/check-in', {
    method: 'POST',
    token: owner.token,
    body: { memberId: member.id },
  });
  assert.equal((await restoredCheckIn.json()).status, 'PRESENT');

  const dashboardAfter = await request(baseUrl, '/dashboard', { token: owner.token });
  const dashboard = await dashboardAfter.json();
  assert.equal(dashboard.totalMembers, 1);
  assert.equal(dashboard.activeMembers, 1);
  assert.equal(dashboard.todayAttendance, 1);
  assert.equal(dashboard.monthlyRevenue, 1074);

  const whatsappStatus = await request(baseUrl, '/whatsapp/status', { token: owner.token });
  assert.equal(whatsappStatus.status, 200);
  assert.equal((await whatsappStatus.json()).configured, false);

  assert.equal((await request(baseUrl, '/payments/razorpay', {
    method: 'POST',
    token: owner.token,
    body: { memberId: member.id, planId: plan.id },
  })).status, 503);
  assert.equal((await request(baseUrl, '/payments/razorpay/unknown', {
    token: owner.token,
  })).status, 404);
  assert.equal((await request(baseUrl, '/payments/razorpay/callback?razorpay_payment_id=pay_test&razorpay_payment_link_id=plink_test&razorpay_payment_link_reference_id=reference_test&razorpay_payment_link_status=paid&razorpay_signature=0000000000000000000000000000000000000000000000000000000000000000')).status, 503);
  assert.equal((await request(baseUrl, '/payments/razorpay/webhook', {
    method: 'POST',
    body: {},
  })).status, 503);

  const otherOwner = await register(baseUrl, 'second');
  assert.equal((await request(baseUrl, `/members/${member.id}`, {
    method: 'PATCH',
    token: otherOwner.token,
    body: { fullName: 'Cross-tenant edit' },
  })).status, 404);
  assert.equal((await request(baseUrl, `/plans/${plan.id}`, {
    method: 'DELETE',
    token: otherOwner.token,
  })).status, 404);
  assert.equal((await request(baseUrl, `/memberships/${renewedMembership.id}`, {
    method: 'PATCH',
    token: otherOwner.token,
    body: { status: 'CANCELLED' },
  })).status, 404);
  assert.equal((await request(baseUrl, `/payments/${payment.id}`, {
    method: 'DELETE',
    token: otherOwner.token,
  })).status, 404);
  assert.equal((await request(baseUrl, `/attendance/${attendance.id}`, {
    method: 'DELETE',
    token: otherOwner.token,
  })).status, 404);
  assert.deepEqual(await (await request(baseUrl, '/members', {
    token: otherOwner.token,
  })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/plans', {
    token: otherOwner.token,
  })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/payments', {
    token: otherOwner.token,
  })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/attendance', {
    token: otherOwner.token,
  })).json(), []);
});

async function register(baseUrl, suffix, credentials = {}) {
  const registration = {
    gymName: `Test Gym ${suffix}`,
    ownerName: `Owner ${suffix}`,
    email: credentials.email ?? `${suffix}@example.test`,
    password: credentials.password ?? 'test-password-123',
  };
  const response = await request(baseUrl, '/auth/register', {
    method: 'POST',
    body: registration,
  });
  assert.equal(response.status, 201);
  return { registration, token: (await response.json()).accessToken };
}

async function request(baseUrl, route, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return response;
}

async function getFreePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer(baseUrl, server, getOutput) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`API process exited early:\n${getOutput()}`);
    try {
      const response = await fetch(`${baseUrl}/dashboard`);
      if (response.status === 401) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`API did not start in time:\n${getOutput()}`);
}
