import { describe, expect, it, vi } from 'vitest';
import { bookingBalance, displayedBookingBalance, paymentDeadlineStatus, RecordsService } from '../../src/staff/records.service.js';
import { BookingStatus } from '../../src/generated/prisma/enums.js';
import { Prisma } from '../../src/generated/prisma/client.js';

describe('Operational read records', () => {
  it('distinguishes deadline boundaries, missing legacy dates and non-payable states', () => {
    const now = new Date('2026-12-03T08:00:00Z');
    expect(paymentDeadlineStatus(BookingStatus.AWAITING_PAYMENT, now, now)).toBe('Overdue');
    expect(paymentDeadlineStatus(BookingStatus.AWAITING_PAYMENT, new Date(now.getTime()+3*86400000), now)).toBe('Due within 3 days');
    expect(paymentDeadlineStatus(BookingStatus.AWAITING_PAYMENT, new Date(now.getTime()+3*86400000+1), now)).toBe('Upcoming');
    expect(paymentDeadlineStatus(BookingStatus.AWAITING_PAYMENT, null, now)).toBe('Not configured');
    expect(paymentDeadlineStatus(BookingStatus.CANCELLED, now, now)).toBe('Not awaiting payment');
  });
  it('does not label a cancelled quote as a currently payable balance', () => {
    expect(displayedBookingBalance(BookingStatus.CANCELLED, new Prisma.Decimal('1200.00'))).toBe('Refer to cancellation or closure settlement');
    expect(displayedBookingBalance(BookingStatus.AWAITING_PAYMENT, new Prisma.Decimal('1200.00'))).toBe('PHP 1200.00');
  });
  it('uses verified money only and clamps an overpayment without rounding evidence', () => {
    const payments = [
      { amount: new Prisma.Decimal('0.10'), paymentStatus: 'PAID' },
      { amount: new Prisma.Decimal('0.20'), paymentStatus: 'CONFIRMED' },
      { amount: new Prisma.Decimal('100.00'), paymentStatus: 'PENDING' },
      { amount: new Prisma.Decimal('100.00'), paymentStatus: 'FAILED' },
    ];
    expect(bookingBalance(new Prisma.Decimal('0.30'), payments).balance.toFixed(2)).toBe('0.00');
    expect(bookingBalance(new Prisma.Decimal('0.20'), payments).received.toFixed(2)).toBe('0.30');
    expect(bookingBalance(new Prisma.Decimal('0.20'), payments).balance.toFixed(2)).toBe('0.00');
  });

  it.each([
    { role: 'CUSTOMER', accountStatus: 'ACTIVE' },
    { role: 'STAFF', accountStatus: 'ACTIVE', staff: { employmentStatus: 'ACTIVE', driver: {} } },
    { role: 'ADMIN', accountStatus: 'INACTIVE' },
  ])('rechecks operator eligibility before querying financial records', async actor => {
    const payment = { findMany: vi.fn(), count: vi.fn() };
    const tx = { userProfile: { findUnique: vi.fn().mockResolvedValue(actor) }, payment };
    const prisma = { $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
    const controller = new RecordsService(prisma as never);
    await expect(controller.list('actor', 'payments', { page: 1, limit: 30, view: 'all' })).rejects.toMatchObject({ status: 403 });
    expect(payment.findMany).not.toHaveBeenCalled();
  });

  it('returns all payment states by default and a bounded pending filter when requested', async () => {
    const payment = { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) };
    const tx = { userProfile: { findUnique: vi.fn().mockResolvedValue({ role: 'ADMIN', accountStatus: 'ACTIVE' }) }, payment };
    const controller = new RecordsService({ $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)) } as never);
    await controller.list('actor', 'payments', { page: 2, limit: 30, view: 'all' });
    expect(payment.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: {}, skip: 30, take: 30 }));
    await controller.list('actor', 'payments', { page: 1, limit: 30, view: 'pending' });
    expect(payment.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { paymentStatus: 'PENDING' } }));
  });
});
