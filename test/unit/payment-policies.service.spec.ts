import { describe, expect, it, vi } from 'vitest';
import { PaymentPoliciesService } from '../../src/payment-policies/payment-policies.service.js';

function setup() {
  const tx = { $queryRaw: vi.fn(), userProfile: { findUnique: vi.fn().mockResolvedValue({ role: 'ADMIN', accountStatus: 'ACTIVE', staff: null }) }, paymentPolicy: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn(), create: vi.fn().mockResolvedValue({ id: 'new-policy', isActive: true }), update: vi.fn() }, masterDataAudit: { create: vi.fn() } };
  return { tx, service: new PaymentPoliciesService({ $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never) };
}
const request = { daysBefore: 3, cutoffMinute: 1020, lateBookingMode: 'REJECT' as const, graceMinutes: 0, expectedActiveId: null, confirmed: true };
describe('Admin payment policy activation', () => {
  it('creates an audited policy using the verified actor', async () => {
    const { tx, service } = setup();
    await service.activate('admin', request);
    expect(tx.paymentPolicy.create).toHaveBeenCalledWith({ data: expect.objectContaining({ daysBefore: 3, createdByAdminId: 'admin', isActive: true }) });
    expect(tx.masterDataAudit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'admin', recordType: 'PAYMENT_POLICY', action: 'ACTIVATE' }) });
  });
  it('denies non-Admin and Driver-linked identities before accessing policies', async () => {
    for (const profile of [{ role: 'STAFF', accountStatus: 'ACTIVE', staff: { employmentStatus: 'ACTIVE' } }, { role: 'ADMIN', accountStatus: 'ACTIVE', staff: { driver: {} } }, null]) {
      const { tx, service } = setup(); tx.userProfile.findUnique.mockResolvedValue(profile);
      await expect(service.activate('actor', request)).rejects.toMatchObject({ status: 403 });
      expect(tx.paymentPolicy.create).not.toHaveBeenCalled();
    }
  });
  it('rejects stale activation and incompatible grace settings', async () => {
    const { tx, service } = setup(); tx.paymentPolicy.findFirst.mockResolvedValue({ id: 'other' });
    await expect(service.activate('admin', request)).rejects.toMatchObject({ status: 409 });
    expect(() => service.activate('admin', { ...request, graceMinutes: 30 })).toThrow('Use zero grace for rejection or review, or a positive grace period');
    expect(tx.paymentPolicy.create).not.toHaveBeenCalled();
  });
  it('activates departure-relative review policy and rejects same-day or implicit grace settings', async () => {
    const { tx, service } = setup();
    await service.activate('admin', { ...request, cutoffMinute: null, lateBookingMode: 'REVIEW' });
    expect(tx.paymentPolicy.create).toHaveBeenCalledWith({ data: expect.objectContaining({ cutoffMinute: null, daysBefore: 3, lateBookingMode: 'REVIEW', graceMinutes: 0 }) });
    expect(() => service.activate('admin', { ...request, cutoffMinute: null, daysBefore: 0 })).toThrow('at least one calendar day');
    expect(() => service.activate('admin', { ...request, lateBookingMode: 'REVIEW', graceMinutes: 30 })).toThrow('zero grace');
  });
});
