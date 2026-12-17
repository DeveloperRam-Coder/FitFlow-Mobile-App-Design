import { createHmac, timingSafeEqual } from 'node:crypto';

type PaymentMethod = 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'NET_BANKING' | 'WALLET' | 'EMI' | 'OTHER';

type PaymentLinkSignatureInput = {
  paymentLinkId: string;
  referenceId: string;
  status: string;
  paymentId: string;
  signature: string;
};

function matchesHexSignature(expected: string, received: string) {
  if (!/^[\da-f]{64}$/i.test(received)) return false;
  const expectedBuffer = Buffer.from(expected, 'hex');
  const receivedBuffer = Buffer.from(received, 'hex');
  return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
}

export function verifyPaymentLinkSignature(input: PaymentLinkSignatureInput, secret: string) {
  const payload = `${input.paymentLinkId}|${input.referenceId}|${input.status}|${input.paymentId}`;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  return matchesHexSignature(expected, input.signature);
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, signature: string, secret: string) {
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  return matchesHexSignature(expected, signature);
}

export function normalizeWhatsAppPhone(phone: string, defaultCountryCode: string) {
  let digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10 && /^\d{1,3}$/.test(defaultCountryCode)) {
    digits = `${defaultCountryCode}${digits}`;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

export function mapRazorpayMethod(method: string): PaymentMethod {
  switch (method.toLowerCase()) {
    case 'upi': return 'UPI';
    case 'card': return 'CARD';
    case 'bank_transfer': return 'BANK_TRANSFER';
    case 'netbanking': return 'NET_BANKING';
    case 'wallet': return 'WALLET';
    case 'emi': return 'EMI';
    default: return 'OTHER';
  }
}

export function buildWhatsAppTemplatePayload(
  recipient: string,
  templateName: string,
  languageCode: string,
  parameters: string[],
) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: recipient,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode },
      components: [{
        type: 'body',
        parameters: parameters.map((text) => ({ type: 'text', text })),
      }],
    },
  };
}
