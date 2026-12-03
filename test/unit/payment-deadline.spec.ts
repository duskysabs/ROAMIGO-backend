import { describe, expect, it } from 'vitest';
import { paymentDeadline } from '../../src/payment-policies/payment-deadline.js';

const policy = { id: 'policy', daysBefore: 3, cutoffMinute: 17 * 60, lateBookingMode: 'REJECT', graceMinutes: 0 };
describe('Calendar-day payment deadlines in Asia/Manila', () => {
  it('uses the third calendar day and local cutoff, not 72 hours before departure', () => {
    const due = paymentDeadline(policy, new Date('2026-12-04T04:00:00Z'), new Date('2026-11-30T00:00:00Z'));
    expect(due.toISOString()).toBe('2026-12-01T09:00:00.000Z');
  });
  it('handles local-date boundaries and year rollover', () => {
    expect(paymentDeadline({ ...policy, cutoffMinute: 0 }, new Date('2027-01-01T16:30:00Z'), new Date('2026-12-01')).toISOString()).toBe('2026-12-29T16:00:00.000Z');
  });
  it('rejects submissions at or after the configured cutoff', () => {
    expect(() => paymentDeadline(policy, new Date('2026-12-04T04:00:00Z'), new Date('2026-12-01T09:00:00Z'))).toThrow('cutoff has passed');
  });
  it('allows only an explicit grace period ending before departure', () => {
    const grace = { ...policy, lateBookingMode: 'GRACE', graceMinutes: 60 };
    expect(paymentDeadline(grace, new Date('2026-12-04T04:00:00Z'), new Date('2026-12-03T00:00:00Z')).toISOString()).toBe('2026-12-03T01:00:00.000Z');
    expect(() => paymentDeadline(grace, new Date('2026-12-04T04:00:00Z'), new Date('2026-12-04T03:30:00Z'))).toThrow('before departure');
  });
  it('rejects a same-day cutoff that is after departure', () => {
    expect(() => paymentDeadline({ ...policy, daysBefore: 0 }, new Date('2026-12-04T04:00:00Z'), new Date('2026-12-01'))).toThrow('before departure');
  });

  it.each([
    ['2026-12-10T01:00:00Z', '2026-12-07T01:00:00.000Z'],
    ['2027-01-01T16:30:00Z', '2026-12-29T16:30:00.000Z'],
    ['2028-03-01T00:15:00Z', '2028-02-27T00:15:00.000Z'],
  ])('keeps each departure clock time across calendar boundaries: %s', (departure, expected) => {
    expect(paymentDeadline({ ...policy, cutoffMinute: null }, new Date(departure), new Date('2026-01-01')).toISOString()).toBe(expected);
  });

  it('keeps a passed deadline for review instead of silently granting grace', () => {
    const departure = new Date('2026-12-10T01:00:00Z');
    expect(paymentDeadline({ ...policy, cutoffMinute: null, lateBookingMode: 'REVIEW' }, departure, new Date('2026-12-07T01:00:00Z')).toISOString()).toBe('2026-12-07T01:00:00.000Z');
    expect(paymentDeadline({ ...policy, cutoffMinute: null, lateBookingMode: 'REVIEW' }, departure, new Date('2026-12-09T01:00:00Z')).toISOString()).toBe('2026-12-07T01:00:00.000Z');
  });
});
