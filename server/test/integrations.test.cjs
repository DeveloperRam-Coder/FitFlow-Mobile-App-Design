const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { Prisma } = require('@prisma/client');
const { RazorpayService } = require('../dist/integrations/razorpay.service');
const { WhatsAppService } = require('../dist/integrations/whatsapp.service');
const { WorkflowsService } = require('../dist/workflows/workflows.service');
const {
  buildWhatsAppTemplatePayload,
  mapRazorpayMethod,
  normalizeWhatsAppPhone,
  verifyPaymentLinkSignature,
  verifyRazorpayWebhookSignature,
} = require('../dist/integrations/provider-helpers');

test('validates payment-link signatures and rejects tampering', () => {
  const secret = 'test-secret';
  const payload = 'plink_test|reference-123|paid|pay_test';
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  const input = {
    paymentLinkId: 'plink_test',
    referenceId: 'reference-123',
    status: 'paid',
    paymentId: 'pay_test',
    signature,
  };

  assert.equal(verifyPaymentLinkSignature(input, secret), true);
  assert.equal(verifyPaymentLinkSignature({ ...input, paymentId: 'pay_other' }, secret), false);
  assert.equal(verifyPaymentLinkSignature({ ...input, signature: 'invalid' }, secret), false);
});

test('verifies Razorpay webhooks against the exact raw payload', () => {
  const secret = 'webhook-secret';
  const rawBody = Buffer.from('{"event":"payment_link.paid"}');
  const signature = createHmac('sha256', secret).update(rawBody).digest('hex');

  assert.equal(verifyRazorpayWebhookSignature(rawBody, signature, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from(`${rawBody} `), signature, secret), false);
});

test('normalizes phone numbers for WhatsApp and maps gateway methods', () => {
  assert.equal(normalizeWhatsAppPhone('+91 98765 43210', '91'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('98765 43210', '91'), '919876543210');
  assert.equal(normalizeWhatsAppPhone('123', '91'), null);
  assert.equal(mapRazorpayMethod('upi'), 'UPI');
  assert.equal(mapRazorpayMethod('netbanking'), 'NET_BANKING');
  assert.equal(mapRazorpayMethod('unknown'), 'OTHER');
});

test('builds a WhatsApp utility-template message payload', () => {
  assert.deepEqual(
    buildWhatsAppTemplatePayload('919876543210', 'fitflow_payment_receipt', 'en', ['Asha', 'FitFlow']),
    {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'fitflow_payment_receipt',
        language: { code: 'en' },
        components: [{
          type: 'body',
          parameters: [
            { type: 'text', text: 'Asha' },
            { type: 'text', text: 'FitFlow' },
          ],
        }],
      },
    },
  );
});

test('queues WhatsApp messages only for opted-in members', async () => {
  const queued = [];
  const transaction = {
    member: {
      async findFirst({ where }) {
        return where.id === 'member_test' && where.whatsappConsent ? { id: where.id } : null;
      },
    },
    whatsAppMessage: {
      async upsert(input) { queued.push(input); },
    },
  };
  const config = { get(_key, fallback) { return fallback; } };
  const service = new WhatsAppService({}, config);
  const input = {
    gymId: 'gym_test',
    memberId: 'member_test',
    memberName: 'Asha',
    memberPhone: '9876543210',
    gymName: 'FitFlow',
    type: 'PAYMENT_RECEIPT',
    dedupeKey: 'payment:payment_test',
    parameters: ['Asha', 'FitFlow', '₹999.00', '16/12/2026', '30 days'],
  };

  await service.enqueue(transaction, input);
  await service.enqueue(transaction, { ...input, memberId: 'not_opted_in' });

  assert.equal(queued.length, 1);
  assert.equal(queued[0].where.dedupeKey, 'payment:payment_test');
  assert.deepEqual(JSON.parse(queued[0].create.parameters), input.parameters);
});

test('updates queued receipt parameters when a payment amount is edited', async () => {
  const parameters = ['Asha', 'FitFlow', '₹999.00', '17/12/2026', 'Gym payment'];
  let savedParameters;
  const transaction = {
    payment: {
      async findFirst() {
        return { id: 'payment_test', status: 'RECORDED', paymentOrderId: null };
      },
      async update({ data }) {
        return {
          id: 'payment_test',
          amount: new Prisma.Decimal(data.amount),
          member: { fullName: 'Asha' },
        };
      },
    },
    whatsAppMessage: {
      async findFirst() {
        return { id: 'message_test', parameters: JSON.stringify(parameters) };
      },
      async update({ data }) {
        savedParameters = JSON.parse(data.parameters);
      },
    },
  };
  const prisma = {
    $transaction: (callback) => callback(transaction),
  };
  const workflows = new WorkflowsService(prisma, {});

  const result = await workflows.updatePayment('gym_test', 'payment_test', { amount: 125 });

  assert.equal(result.amount, 125);
  assert.equal(savedParameters[2], '₹125.00');
});

test('creates a Razorpay payment link using the server-side plan price', async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  let createdPayload;
  let savedOrder;
  const configValues = {
    RAZORPAY_MODE: 'test',
    RAZORPAY_KEY_ID: 'rzp_test_fixture',
    RAZORPAY_KEY_SECRET: 'secret-fixture',
    WHATSAPP_DEFAULT_COUNTRY_CODE: '91',
  };
  const config = {
    get(key, fallback) { return configValues[key] ?? fallback; },
    getOrThrow(key) {
      if (!configValues[key]) throw new Error(`Missing config: ${key}`);
      return configValues[key];
    },
  };
  const prisma = {
    member: {
      async findFirst() {
        return {
          id: 'member_test',
          fullName: 'Asha Member',
          phone: '98765 43210',
          email: 'asha@example.test',
          gym: { name: 'FitFlow Test Gym' },
        };
      },
    },
    plan: {
      async findFirst() {
        return { id: 'plan_test', name: '30 days', price: new Prisma.Decimal('999.00') };
      },
    },
    paymentOrder: {
      async create({ data }) {
        savedOrder = { id: 'order_local_test', status: 'PENDING', checkoutUrl: null, paidAt: null, ...data };
        return savedOrder;
      },
      async update({ where, data }) {
        assert.equal(where.id, savedOrder.id);
        savedOrder = { ...savedOrder, ...data };
        return savedOrder;
      },
    },
  };
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://api.razorpay.com/v1/payment_links/');
    assert.equal(
      Buffer.from(options.headers.Authorization.slice('Basic '.length), 'base64').toString(),
      'rzp_test_fixture:secret-fixture',
    );
    createdPayload = JSON.parse(options.body);
    return new Response(JSON.stringify({
      id: 'plink_fixture',
      short_url: 'https://rzp.io/i/fixture',
      reference_id: createdPayload.reference_id,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const service = new RazorpayService(prisma, config, {});
  const result = await service.createPaymentLink('gym_test', 'member_test', 'plan_test');

  assert.equal(createdPayload.amount, 99900);
  assert.equal(createdPayload.currency, 'INR');
  assert.equal(createdPayload.accept_partial, false);
  assert.deepEqual(createdPayload.notify, { sms: false, email: false });
  assert.equal(createdPayload.customer.contact, '+919876543210');
  assert.equal(savedOrder.status, 'PENDING');
  assert.equal(result.checkoutUrl, 'https://rzp.io/i/fixture');
  assert.equal(result.amount, 999);
});

test('refuses to create gateway links below Razorpay minimum without an external call', async () => {
  const config = {
    get(key, fallback) {
      return ({ RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'secret' })[key] ?? fallback;
    },
    getOrThrow(key) { return this.get(key); },
  };
  let created = false;
  const prisma = {
    member: { async findFirst() { return { id: 'member', fullName: 'Member', phone: '', gym: { name: 'Gym' } }; } },
    plan: { async findFirst() { return { id: 'plan', name: 'Free', price: new Prisma.Decimal('0.50') }; } },
    paymentOrder: { async create() { created = true; } },
  };
  const service = new RazorpayService(prisma, config, {});

  await assert.rejects(
    service.createPaymentLink('gym', 'member', 'plan'),
    /at least ₹1\.00/,
  );
  assert.equal(created, false);
});
