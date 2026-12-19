const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { existsSync, rmSync } = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { hash } = require('bcryptjs');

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
  assert.equal((await request(baseUrl, '/dashboard', {
    token: 'not-a-valid-token',
  })).status, 401);
  assert.deepEqual(await (await request(baseUrl, '/auth/setup-status')).json(), {
    hasUsers: false,
  });

  const invalidRegistration = await request(baseUrl, '/auth/register', {
    method: 'POST',
    body: {
      gymName: 'X',
      gymPhone: '1234567890',
      ownerName: 'Owner',
      ownerPhone: '1234567890',
      email: 'bad',
      password: 'short',
    },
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
  const ownerProfile = await request(baseUrl, '/auth/profile', { token: owner.token });
  assert.equal(ownerProfile.status, 200);
  const profile = await ownerProfile.json();
  assert.equal(profile.role, 'OWNER');
  assert.equal(profile.ownerPhone, owner.registration.ownerPhone);
  assert.equal(profile.gymPhone, owner.registration.gymPhone);
  assert.equal(profile.gymEmail, owner.registration.gymEmail);
  assert.deepEqual(await (await request(baseUrl, '/auth/setup-status')).json(), {
    hasUsers: true,
  });

  const dashboardBefore = await request(baseUrl, '/dashboard', { token: owner.token });
  assert.equal(dashboardBefore.status, 200);
  const emptyDashboard = await dashboardBefore.json();
  assert.equal(emptyDashboard.totalMembers, 0);
  assert.equal(emptyDashboard.activeMembers, 0);
  assert.equal(emptyDashboard.expiringSoon, 0);
  assert.equal(emptyDashboard.monthlyRevenue, 0);
  assert.deepEqual(emptyDashboard.recentPayments, []);
  assert.deepEqual(emptyDashboard.upcomingExpiries, []);
  assert.deepEqual(await (await request(baseUrl, '/members', { token: owner.token })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/plans', { token: owner.token })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/payments', { token: owner.token })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/payments/pending', { token: owner.token })).json(), []);
  assert.equal((await (await request(baseUrl, '/payments/stats', {
    token: owner.token,
  })).json()).totalCollected, 0);

  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const orphanEmail = 'gymless@example.test';
  const orphan = await prisma.user.create({
    data: {
      fullName: 'Gymless Owner',
      phone: '9876543210',
      email: orphanEmail,
      passwordHash: await hash('test-password-123', 4),
      role: 'OWNER',
    },
  });
  await prisma.$disconnect();
  const orphanLogin = await request(baseUrl, '/auth/login', {
    method: 'POST',
    body: { email: orphanEmail, password: 'test-password-123' },
  });
  assert.equal(orphanLogin.status, 201);
  const orphanToken = (await orphanLogin.json()).accessToken;
  const orphanProfile = await request(baseUrl, '/auth/profile', { token: orphanToken });
  assert.equal((await orphanProfile.json()).gymId, null);
  assert.equal((await request(baseUrl, '/dashboard', { token: orphanToken })).status, 403);
  const gymSetup = await request(baseUrl, '/auth/gym', {
    method: 'POST',
    token: orphanToken,
    body: {
      gymName: 'Recovered Gym',
      gymPhone: '9876543211',
      gymEmail: 'contact@recovered.example.test',
      gymAddress: 'Main Street',
    },
  });
  assert.equal(gymSetup.status, 201);
  const createdGym = await gymSetup.json();
  assert.equal(createdGym.gymName, 'Recovered Gym');
  assert.equal((await request(baseUrl, '/dashboard', { token: orphanToken })).status, 200);
  const deleteGymDb = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await deleteGymDb.gym.delete({ where: { id: createdGym.gymId } });
  await deleteGymDb.$disconnect();
  assert.equal((await (await request(baseUrl, '/auth/profile', {
    token: orphanToken,
  })).json()).gymId, null);
  assert.equal((await request(baseUrl, '/dashboard', { token: orphanToken })).status, 403);
  const restoredGym = await request(baseUrl, '/auth/gym', {
    method: 'POST',
    token: orphanToken,
    body: { gymName: 'Restored Gym', gymPhone: '9876543212' },
  });
  assert.equal(restoredGym.status, 201);
  const missingMember = await request(baseUrl, '/members/missing-id', {
    method: 'PATCH',
    token: owner.token,
    body: { fullName: 'Missing' },
  });
  assert.equal(missingMember.status, 404);
  assert.equal((await request(baseUrl, '/payments/missing-id', {
    token: owner.token,
  })).status, 404);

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
  const pendingInvoicesResponse = await request(baseUrl, '/payments/pending', {
    token: owner.token,
  });
  assert.equal(pendingInvoicesResponse.status, 200);
  const pendingInvoices = await pendingInvoicesResponse.json();
  const renewedInvoice = pendingInvoices.find((invoice) => invoice.membershipId === renewedMembership.id);
  assert.equal(renewedInvoice.totalFee, 1199);
  assert.equal(renewedInvoice.paidAmount, 75);
  assert.equal(renewedInvoice.balance, 1124);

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

  const secondPlanResponse = await request(baseUrl, '/plans', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Quarterly', durationDays: 90, price: 2499 },
  });
  assert.equal(secondPlanResponse.status, 201);
  const secondPlan = await secondPlanResponse.json();
  const changedPlanResponse = await request(baseUrl, `/memberships/${renewedMembership.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { planId: secondPlan.id },
  });
  assert.equal(changedPlanResponse.status, 200);
  const changedInvoice = (await (await request(baseUrl, '/payments/pending', {
    token: owner.token,
  })).json()).find((invoice) => invoice.membershipId === renewedMembership.id);
  assert.equal(changedInvoice.totalFee, 2499);

  const memberList = await request(baseUrl, '/members', { token: owner.token });
  assert.equal(memberList.status, 200);
  assert.equal((await memberList.json()).length, 1);
  const searchedMembers = await request(baseUrl, '/members?search=987654', { token: owner.token });
  assert.equal((await searchedMembers.json())[0].id, member.id);

  const deactivatedMember = await request(baseUrl, `/members/${member.id}`, {
    method: 'DELETE',
    token: owner.token,
  });
  assert.equal(deactivatedMember.status, 200);
  const inactiveMember = await deactivatedMember.json();
  assert.equal(inactiveMember.status, 'INACTIVE');
  assert.equal((await (await request(baseUrl, `/members/${member.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { status: 'ACTIVE' },
  })).json()).status, 'ACTIVE');

  const paymentResponse = await request(baseUrl, '/payments', {
    method: 'POST',
    token: owner.token,
    body: {
      memberId: member.id,
      invoiceId: renewedInvoice.id,
      amount: 125,
      method: 'CASH',
      idempotencyKey: 'fitflow-test-payment-1',
    },
  });
  assert.equal(paymentResponse.status, 201);
  const payment = await paymentResponse.json();
  assert.equal(payment.amount, 125);
  assert.equal(payment.invoiceId, renewedInvoice.id);
  const paymentRetry = await request(baseUrl, '/payments', {
    method: 'POST',
    token: owner.token,
    body: {
      memberId: member.id,
      invoiceId: renewedInvoice.id,
      amount: 125,
      method: 'CASH',
      idempotencyKey: 'fitflow-test-payment-1',
    },
  });
  assert.equal((await paymentRetry.json()).id, payment.id);
  const historyResponse = await request(baseUrl, '/payments/history?search=Asha&limit=2', {
    token: owner.token,
  });
  assert.equal(historyResponse.status, 200);
  const history = await historyResponse.json();
  assert.equal(history.total, 3);
  assert.equal(history.data.length, 2);
  const updatedPayment = await request(baseUrl, `/payments/${payment.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { amount: 150, method: 'UPI' },
  });
  assert.equal((await updatedPayment.json()).amount, 150);
  const receiptResponse = await request(baseUrl, `/payments/${payment.id}/receipt`, {
    token: owner.token,
  });
  assert.equal(receiptResponse.status, 200);
  const receipt = await receiptResponse.json();
  assert.equal(receipt.payment.amount, 150);
  assert.equal(receipt.remainingBalance, 2274);
  const statsResponse = await request(baseUrl, '/payments/stats', { token: owner.token });
  assert.equal((await statsResponse.json()).totalCollected, 1224);
  const refundResponse = await request(baseUrl, `/payments/${payment.id}/refunds`, {
    method: 'POST',
    token: owner.token,
    body: { amount: 25, reason: 'Test partial refund' },
  });
  assert.equal(refundResponse.status, 201);
  const refunded = await refundResponse.json();
  assert.equal(refunded.refundedAmount, 25);
  assert.equal((await request(baseUrl, `/payments/${payment.id}/refunds`, {
    method: 'POST',
    token: owner.token,
    body: { amount: 200, reason: 'Too much' },
  })).status, 400);
  const refundedHistory = await request(baseUrl, '/payments/history?status=REFUNDED', {
    token: owner.token,
  });
  assert.equal((await refundedHistory.json()).total, 1);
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

  const dashboardAfter = await request(baseUrl, '/dashboard', { token: owner.token });
  const dashboard = await dashboardAfter.json();
  assert.equal(dashboard.totalMembers, 1);
  assert.equal(dashboard.activeMembers, 1);
  assert.equal(dashboard.monthlyRevenue, 1074);
  assert.equal('todayAttendance' in dashboard, false);

  assert.equal((await request(baseUrl, '/attendance', { token: owner.token })).status, 404);
  assert.equal((await request(baseUrl, '/whatsapp/messages', { token: owner.token })).status, 404);
  assert.equal((await request(baseUrl, '/payments/razorpay', {
    method: 'POST',
    token: owner.token,
    body: { memberId: member.id, planId: plan.id },
  })).status, 404);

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
  assert.deepEqual(await (await request(baseUrl, '/members', {
    token: otherOwner.token,
  })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/plans', {
    token: otherOwner.token,
  })).json(), []);
  assert.deepEqual(await (await request(baseUrl, '/payments', {
    token: otherOwner.token,
  })).json(), []);
  assert.equal((await request(baseUrl, `/members/${member.id}/permanent`, {
    method: 'DELETE',
    token: otherOwner.token,
  })).status, 404);
  const permanentDelete = await request(baseUrl, `/members/${member.id}/permanent`, {
    method: 'DELETE',
    token: owner.token,
  });
  assert.equal(permanentDelete.status, 200);
  const remainingMembers = await (await request(baseUrl, '/members', { token: owner.token })).json();
  assert.equal(remainingMembers.length, 0);
  const retainedPayments = await (await request(baseUrl, '/payments', {
    token: owner.token,
  })).json();
  assert.equal(retainedPayments.length, 3);
  assert.equal(retainedPayments.filter((item) => item.member.fullName === 'Asha Member').length, 1);
  assert.equal(retainedPayments.filter((item) => item.member.fullName === 'Asha Updated').length, 2);

  const deleteUserDb = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await deleteUserDb.user.delete({ where: { email: orphanEmail } });
  await deleteUserDb.$disconnect();
  assert.equal((await request(baseUrl, '/auth/profile', { token: orphanToken })).status, 401);

  server.kill();
  await new Promise((resolve) => server.once('exit', resolve));
  server = spawn(process.execPath, ['dist/main.js'], {
    cwd: serverRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { output += chunk.toString(); });
  server.stderr.on('data', (chunk) => { output += chunk.toString(); });
  await waitForServer(baseUrl, server, () => output);
  const persistedDashboard = await request(baseUrl, '/dashboard', { token: owner.token });
  assert.equal(persistedDashboard.status, 200);
  const persisted = await persistedDashboard.json();
  assert.equal(persisted.totalMembers, 0);
  assert.equal(persisted.recentPayments.length, 3);
});

async function register(baseUrl, suffix, credentials = {}) {
  const registration = {
    gymName: `Test Gym ${suffix}`,
    gymPhone: '9876543210',
    gymEmail: `${suffix}@gym.example.test`,
    gymAddress: '10 Main Street',
    ownerName: `Owner ${suffix}`,
    ownerPhone: '9876543211',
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

async function request(baseUrl, route, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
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
