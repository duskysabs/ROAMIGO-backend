import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '../../src/generated/prisma/client.js';
import { BookingStatus, PaymentStatus } from '../../src/generated/prisma/enums.js';
import { DashboardService } from '../../src/dashboard/dashboard.service.js';
import { describe, expect, it, vi } from 'vitest';

function fixture(options: { authorized?: boolean } = {}) {
  const authorized = options.authorized ?? true;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    userProfile: { findUnique: vi.fn().mockResolvedValue(authorized ? {
      accountStatus: 'ACTIVE', role: 'STAFF', staff: { id: 'staff-1', employmentStatus: 'ACTIVE', driver: null },
    } : null) },
    booking: {
      groupBy: vi.fn().mockResolvedValue([
        { bookingStatus: BookingStatus.DISPATCHED, _count: { _all: 2 } },
      ]),
      findMany: vi.fn()
        .mockResolvedValueOnce([{ id: 'trip-1' }])
        .mockResolvedValueOnce([{ id: 'late-1' }]),
      count: vi.fn().mockResolvedValue(1),
    },
    payment: {
      aggregate: vi.fn().mockResolvedValue({ _sum: { amount: new Prisma.Decimal('1234.50') } }),
      count: vi.fn().mockResolvedValue(2),
      findMany: vi.fn().mockResolvedValue([{ id: 'receipt-1' }]),
    },
    assignmentRequest: {
      count: vi.fn().mockResolvedValue(3),
      findMany: vi.fn().mockResolvedValue([{ bookingId: 'booking-1' }]),
    },
  };
  const prisma = { $transaction: vi.fn(async (callback) => callback(tx)) };
  return { tx, service: new DashboardService(prisma as never) };
}

describe('DashboardService', () => {
  it('returns exact totals, complete status counts, bounded lists and one as-of time', async () => {
    const { tx, service } = fixture();
    const result = await service.summary('operator-1', 7);

    expect(result.accounting.verifiedGrossCollectionsPhp).toBe('1234.50');
    expect(result.accounting.pendingReceiptCount).toBe(2);
    expect(result.overdueUnpaid.count).toBe(1);
    expect(result.assignments.pendingCount).toBe(3);
    expect(result.bookings.statusCounts.DISPATCHED).toBe(2);
    expect(result.bookings.statusCounts.CANCELLED).toBe(0);
    expect(tx.payment.aggregate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ paymentStatus: PaymentStatus.PAID, currency: 'PHP', paidAt: { not: null } }),
    }));
    expect(tx.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 7 }));
    expect(tx.booking.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ startDatetime: { gte: result.asOf } }), take: 7,
    }));
    expect(tx.booking.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({ paymentDueAt: { lte: result.asOf } }), take: 7,
    }));
  });

  it('caps list size defensively', async () => {
    const { tx, service } = fixture();
    await service.summary('operator-1', 500);
    expect(tx.assignmentRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 50 }));
  });

  it('rejects anyone who is not an active non-driver staff operator', async () => {
    const { service } = fixture({ authorized: false });
    await expect(service.summary('customer-1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
