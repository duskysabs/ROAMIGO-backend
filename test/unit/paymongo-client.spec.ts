import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestCheckout, expireVerifiedTestCheckout, getVerifiedTestPayment, testSecretKey } from '../../src/payments/paymongo-client.js';

describe('PayMongo test API boundary', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('refuses a live key before contacting PayMongo', () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_live_wrong_mode');
    expect(testSecretKey).toThrow();
  });

  it('expires an active unpaid session and verifies terminal state by retrieval', async () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    let status = 'active';
    const fetchMock = vi.fn(async (_url, init) => {
      if (init.method === 'POST') status = 'expired';
      return { ok: true, json: async () => ({ data: { id: 'cs_123', attributes: { livemode: false, status, payments: [] } } }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    await expireVerifiedTestCheckout('cs_123');
    expect(fetchMock.mock.calls.map(call => call[1].method)).toEqual(['GET', 'POST', 'GET']);
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.paymongo.com/v1/checkout_sessions/cs_123/expire');
    fetchMock.mockClear();
    await expireVerifiedTestCheckout('cs_123');
    expect(fetchMock.mock.calls.map(call => call[1].method)).toEqual(['GET']);
  });

  it.each(['paid', 'pending', 'processing', 'unknown'])('refuses expiry with a %s provider payment', async status => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { id: 'cs_123', attributes: { livemode: false, status: 'active', payments: [{ attributes: { status } }] } } }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(expireVerifiedTestCheckout('cs_123')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed and live expiry proof even when expiry was requested', async () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    for (const attributes of [{ livemode: true, status: 'expired', payments: [] }, { livemode: false, status: 'expired' }, { livemode: false, status: 'unknown', payments: [] }]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { id: 'cs_123', attributes } }) }));
      await expect(expireVerifiedTestCheckout('cs_123')).rejects.toThrow();
    }
  });

  it('retrieves after a refused expiry and does not accept a still-active session', async () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    const fetchMock = vi.fn(async (_url, init) => init.method === 'POST'
      ? { ok: false, status: 400 }
      : { ok: true, json: async () => ({ data: { id: 'cs_123', attributes: { livemode: false, status: 'active', payments: [] } } }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(expireVerifiedTestCheckout('cs_123')).rejects.toThrow('still active');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('sends the server-priced PHP amount in centavos and returns the hosted URL', async () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      data: { id: 'cs_123', attributes: { livemode: false, checkout_url: 'https://checkout.paymongo.com/cs_123' } },
    }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = await createTestCheckout({ bookingId: 'booking-id', amountCentavos: 120000,
      successUrl: 'https://example.com/success', cancelUrl: 'https://example.com/cancel' });
    expect(result.sessionId).toBe('cs_123');
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.paymongo.com/v1/checkout_sessions');
    expect(JSON.parse(request.body).data.attributes).toMatchObject({
      line_items: [{ amount: 120000, currency: 'PHP', name: 'ROAMIGO booking', quantity: 1 }],
      reference_number: 'booking-id',
    });
    expect(request.headers.Authorization).toMatch(/^Basic /);
    expect(request.headers['Idempotency-Key']).toBe('roamigo-test-checkout-booking-id');
  });

  it('only accepts a test session with one paid PHP payment', async () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      data: { id: 'cs_123', attributes: { livemode: false, payments: [
        { attributes: { status: 'paid', amount: 120000, currency: 'PHP' } },
      ] } },
    }) }));
    await expect(getVerifiedTestPayment('cs_123')).resolves.toEqual({ amountCentavos: 120000, currency: 'PHP' });
  });
  it('rejects checkout redirects outside the provider and refuses live responses', async () => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    for (const attributes of [{ livemode: false, checkout_url: 'https://foreign.example/cs_123' }, { livemode: true, checkout_url: 'https://checkout.paymongo.com/cs_123' }]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { id: 'cs_123', attributes } }) }));
      await expect(createTestCheckout({ bookingId: 'booking', amountCentavos: 120000, successUrl: 'https://example.com/success', cancelUrl: 'https://example.com/cancel' })).rejects.toThrow('invalid checkout session');
    }
  });

  it.each([
    ['card', { category: 'CARD', source: 'card' }],
    ['gcash', { category: 'E_WALLET', source: 'gcash' }],
    ['paymaya', { category: 'E_WALLET', source: 'paymaya' }],
    ['unknown', undefined],
    [undefined, undefined],
  ])('uses only the paid payment source for %s, never the enabled checkout methods', async (type, method) => {
    vi.stubEnv('PAYMONGO_TEST_SECRET_KEY', 'sk_test_example');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      data: { id: 'cs_123', attributes: { livemode: false, payment_method_types: ['card', 'gcash'], payments: [
        { attributes: { status: 'paid', amount: 120000, currency: 'PHP', source: { type, billing: 'must not be retained' } } },
      ] } },
    }) }));
    await expect(getVerifiedTestPayment('cs_123')).resolves.toEqual({ amountCentavos: 120000, currency: 'PHP', ...(method ? { method } : {}) });
  });
});
