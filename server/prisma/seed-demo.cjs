require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });

const { PrismaClient } = require('@prisma/client');

async function seedDemoData(prisma, gymId) {
  const gym = await prisma.gym.findUnique({ where: { id: gymId }, select: { id: true, name: true } });
  if (!gym) throw new Error(`Gym not found: ${gymId}`);

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const plans = [];
  const members = [];
  for (let index = 1; index <= 10; index += 1) {
    const suffix = String(index).padStart(2, '0');
    const plan = await prisma.plan.upsert({
      where: { id: `demo_plan_${gymId}_${suffix}` },
      create: {
        id: `demo_plan_${gymId}_${suffix}`,
        gymId,
        name: `Demo Plan ${suffix}`,
        description: `Sample ${index * 30}-day membership plan`,
        durationDays: index * 30,
        price: 500 + index * 100,
      },
      update: {},
    });
    const member = await prisma.member.upsert({
      where: { id: `demo_member_${gymId}_${suffix}` },
      create: {
        id: `demo_member_${gymId}_${suffix}`,
        gymId,
        fullName: `Demo Member ${suffix}`,
        phone: `+919900000${String(100 + index)}`,
        email: `demo.member.${suffix}@example.test`,
        whatsappConsent: false,
        status: 'ACTIVE',
      },
      update: {},
    });
    plans.push(plan);
    members.push(member);
  }

  for (let index = 0; index < 10; index += 1) {
    const suffix = String(index + 1).padStart(2, '0');
    const member = members[index];
    const plan = plans[index];
    const startDate = new Date(today);
    startDate.setUTCDate(startDate.getUTCDate() - 7);
    const endDate = new Date(startDate);
    endDate.setUTCDate(endDate.getUTCDate() + plan.durationDays);
    const membership = await prisma.membership.upsert({
      where: { id: `demo_membership_${gymId}_${suffix}` },
      create: {
        id: `demo_membership_${gymId}_${suffix}`,
        gymId,
        memberId: member.id,
        planId: plan.id,
        startDate,
        endDate,
        status: 'ACTIVE',
      },
      update: {},
    });
    const paidAt = new Date(today);
    paidAt.setUTCDate(paidAt.getUTCDate() - index);
    await prisma.payment.upsert({
      where: { id: `demo_payment_${gymId}_${suffix}` },
      create: {
        id: `demo_payment_${gymId}_${suffix}`,
        gymId,
        memberId: member.id,
        membershipId: membership.id,
        amount: plan.price,
        method: ['UPI', 'CASH', 'CARD', 'BANK_TRANSFER'][index % 4],
        status: 'RECORDED',
        paidAt,
      },
      update: {},
    });
    const checkedInAt = new Date(today);
    checkedInAt.setUTCHours(6 + index, 30, 0, 0);
    await prisma.attendance.upsert({
      where: { id: `demo_attendance_${gymId}_${suffix}` },
      create: {
        id: `demo_attendance_${gymId}_${suffix}`,
        gymId,
        memberId: member.id,
        date: today,
        checkedInAt,
        status: 'PRESENT',
      },
      update: {},
    });
  }

  return { gymName: gym.name, members: members.length, plans: plans.length, memberships: 10, payments: 10, attendance: 10 };
}

async function main() {
  if (!process.argv.includes('--confirm')) {
    throw new Error('Demo data was not added. Re-run with --confirm to seed the selected gym.');
  }

  const prisma = new PrismaClient();
  try {
    const gymId = process.env.DEMO_GYM_ID;
    let selectedGymId = gymId;
    if (!selectedGymId) {
      const gyms = await prisma.gym.findMany({ select: { id: true }, take: 2 });
      if (gyms.length !== 1) {
        throw new Error('Set DEMO_GYM_ID when the database does not contain exactly one gym.');
      }
      selectedGymId = gyms[0].id;
    }

    const counts = await prisma.$transaction(
      (transaction) => seedDemoData(transaction, selectedGymId),
      { timeout: 30_000 },
    );
    console.log(`Added or retained demo records for ${counts.gymName}:`);
    console.log(`Members ${counts.members}, plans ${counts.plans}, memberships ${counts.memberships}, payments ${counts.payments}, attendance ${counts.attendance}.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { seedDemoData };
