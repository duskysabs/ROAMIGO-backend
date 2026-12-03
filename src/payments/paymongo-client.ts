import { BadGatewayException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { PaymentMethod } from '../generated/prisma/enums.js';

type Resource = { id?: unknown; attributes?: Record<string, unknown> };

export class PaymongoRejectedRequest extends BadGatewayException {}

export function testSecretKey(): string {
  const key = process.env.PAYMONGO_TEST_SECRET_KEY;
  if (!key?.startsWith('sk_test_')) throw new ServiceUnavailableException('PayMongo test checkout is not configured');
  return key;
}

function headers(key: string) {
  return { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, Accept: 'application/json', 'Content-Type': 'application/json' };
}

async function paymongoRequest(path: string, init: RequestInit) {
  let response: Response;
  try {
    response = await fetch(`https://api.paymongo.com/v1${path}`, { ...init, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new BadGatewayException('PayMongo test API could not be reached');
  }
  if (!response.ok) {
    const message = `PayMongo test API rejected the request (${response.status})`;
    if (response.status >= 400 && response.status < 500 && ![408, 409].includes(response.status)) {
      throw new PaymongoRejectedRequest(message);
    }
    throw new BadGatewayException(message);
  }
  try {
    return await response.json() as { data?: Resource };
  } catch {
    throw new BadGatewayException('PayMongo test API returned an invalid response');
  }
}

export async function createTestCheckout(input: { bookingId: string; amountCentavos: number; successUrl: string; cancelUrl: string }) {
  const methods = (process.env.PAYMONGO_TEST_PAYMENT_METHODS ?? 'card').split(',').map((method) => method.trim());
  if (!methods.length || methods.some((method) => !['card', 'gcash', 'paymaya'].includes(method)) || new Set(methods).size !== methods.length) {
    throw new ServiceUnavailableException('PAYMONGO_TEST_PAYMENT_METHODS has an invalid value');
  }
  const result = await paymongoRequest('/checkout_sessions', {
    method: 'POST', headers: { ...headers(testSecretKey()), 'Idempotency-Key': `roamigo-test-checkout-${input.bookingId}` },
    body: JSON.stringify({ data: { attributes: {
      line_items: [{ currency: 'PHP', amount: input.amountCentavos, name: 'ROAMIGO booking', quantity: 1 }],
      payment_method_types: methods,
      success_url: input.successUrl, cancel_url: input.cancelUrl,
      reference_number: input.bookingId,
      description: `ROAMIGO booking ${input.bookingId}`,
      send_email_receipt: false,
    } } }),
  });
  const id = result.data?.id;
  const url = result.data?.attributes?.checkout_url;
  let allowedUrl = false;
  try {
    const parsed = new URL(typeof url === 'string' ? url : '');
    allowedUrl = parsed.protocol === 'https:' && parsed.hostname === 'checkout.paymongo.com' && !parsed.username && !parsed.password && !parsed.port;
  } catch { /* Reject malformed provider URLs. */ }
  if (typeof id !== 'string' || !/^cs_[A-Za-z0-9]+$/.test(id) || result.data?.attributes?.livemode !== false || !allowedUrl) {
    throw new BadGatewayException('PayMongo test API returned an invalid checkout session');
  }
  return { sessionId: id, checkoutUrl: url as string };
}

export async function getVerifiedTestPayment(sessionId: string): Promise<{ amountCentavos: number; currency: string; method?: { category: PaymentMethod; source: 'card' | 'gcash' | 'paymaya' } }> {
  if (!/^cs_[A-Za-z0-9]+$/.test(sessionId)) throw new BadGatewayException('Invalid PayMongo checkout session');
  const result = await paymongoRequest(`/checkout_sessions/${sessionId}`, { method: 'GET', headers: headers(testSecretKey()) });
  if (result.data?.id !== sessionId || result.data.attributes?.livemode !== false) {
    throw new BadGatewayException('PayMongo checkout session does not match test mode');
  }
  const payments = result.data.attributes.payments;
  if (!Array.isArray(payments)) throw new BadGatewayException('PayMongo has not confirmed a payment');
  const paid = payments.filter((payment: Resource) => payment?.attributes?.status === 'paid');
  if (paid.length !== 1 || !Number.isSafeInteger(paid[0]?.attributes?.amount) || paid[0].attributes.amount <= 0 || typeof paid[0].attributes.currency !== 'string') {
    throw new BadGatewayException('PayMongo has not confirmed one full payment');
  }
  const source = paid[0].attributes.source;
  const type = source && typeof source === 'object' && !Array.isArray(source)
    ? (source as Record<string, unknown>).type : undefined;
  const method = type === 'card' ? { category: PaymentMethod.CARD, source: type } as const
    : type === 'gcash' || type === 'paymaya' ? { category: PaymentMethod.E_WALLET, source: type } as const
    : undefined;
  return { amountCentavos: paid[0].attributes.amount as number, currency: paid[0].attributes.currency as string,
    ...(method ? { method } : {}) };
}

export async function expireVerifiedTestCheckout(sessionId: string): Promise<void> {
  if (!/^cs_[A-Za-z0-9]+$/.test(sessionId)) throw new BadGatewayException('Invalid PayMongo checkout session');
  const requestHeaders = headers(testSecretKey());
  const read = async () => {
    const result = await paymongoRequest(`/checkout_sessions/${sessionId}`, { method: 'GET', headers: requestHeaders });
    const attributes = result.data?.attributes;
    if (result.data?.id !== sessionId || attributes?.livemode !== false || !['active', 'expired'].includes(attributes.status as string) || !Array.isArray(attributes.payments)) {
      throw new BadGatewayException('PayMongo test expiry state could not be verified');
    }
    if (attributes.payments.some((payment: Resource) => payment?.attributes?.status !== 'failed')) {
      throw new ConflictException('PayMongo has a paid, ongoing or unknown payment; reconcile or review it before cancellation');
    }
    return attributes.status;
  };
  if (await read() === 'expired') return;
  try {
    await paymongoRequest(`/checkout_sessions/${sessionId}/expire`, { method: 'POST', headers: requestHeaders });
  } catch (error) {
    // A concurrent expiry may be reported as a client error; only retrieval proves the outcome.
    if (!(error instanceof PaymongoRejectedRequest)) throw error;
  }
  if (await read() !== 'expired') throw new ConflictException('PayMongo checkout is still active; booking cancellation remains blocked');
}
