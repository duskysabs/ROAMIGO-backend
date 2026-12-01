import { describe, it, expect, vi } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { DashboardService } from '../../src/dashboard/dashboard.service.js';

function setup(profile: unknown = { role: 'ADMIN', accountStatus: 'ACTIVE', staff: null }) {
  const tx = {
    userProfile: { findUnique: vi.fn().mockResolvedValue(profile) },
    booking: { groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]), aggregate: vi.fn().mockResolvedValue({ _sum: { finalQuotedPrice: null }, _count: { _all: 0 } }) },
    vehicleType: { findMany: vi.fn().mockResolvedValue([]) }, vehicle: { groupBy: vi.fn().mockResolvedValue([]) },
    payment: { aggregate: vi.fn().mockResolvedValue({ _sum: { amount: null }, _count: { _all: 0 } }), count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
    refund: { count: vi.fn().mockResolvedValue(0) }, assignmentRequest: { count: vi.fn().mockResolvedValue(0) },
  };
  const transaction = vi.fn((work: (client: typeof tx) => unknown) => work(tx));
  return { tx, transaction, service: new DashboardService({ $transaction: transaction } as never) };
}
describe('Live dashboard summaries', () => {
  it.each([null, { role: 'CUSTOMER', accountStatus: 'ACTIVE' }, { role: 'STAFF', accountStatus: 'ACTIVE', staff: { employmentStatus: 'INACTIVE' } }, { role: 'ADMIN', accountStatus: 'INACTIVE' }, { role: 'ADMIN', accountStatus: 'ACTIVE', staff: { driver: {} } }])('denies ineligible profiles before reading aggregates: %j', async profile => {
    const { tx, service } = setup(profile);
    await expect(service.booking('actor')).rejects.toMatchObject({ status: 403 });
    await expect(service.accounting('actor')).rejects.toMatchObject({ status: 403 });
    expect(tx.booking.groupBy).not.toHaveBeenCalled(); expect(tx.payment.aggregate).not.toHaveBeenCalled();
  });
  it('returns real zeros for empty authorized data and uses a consistent snapshot', async () => {
    const { service, transaction } = setup({ role: 'STAFF', accountStatus: 'ACTIVE', staff: { employmentStatus: 'ACTIVE', driver: null } });
    expect(await service.booking('staff')).toMatchObject({ totalBookings: 0, upcomingTrips: 0, fleet: [], recentBookings: [] });
    expect(await service.accounting('staff')).toMatchObject({ grossCollections: '0.00', outstandingBalance: '0.00', overdueBookings: 0, followUp: [] });
    expect(transaction).toHaveBeenLastCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
  });
  it('counts all states and distinguishes operational fleet from trip availability', async () => {
    const { tx, service } = setup();
    tx.booking.groupBy.mockResolvedValue([{ bookingStatus: 'BOOKING_REVIEW', _count: { _all: 2 } }, { bookingStatus: 'DISPATCHED', _count: { _all: 3 } }] as never);
    tx.vehicleType.findMany.mockResolvedValue([{ id: 'van', vehicleType: 'VAN' }] as never);
    tx.vehicle.groupBy.mockResolvedValue([{ vehicleTypeId: 'van', vehicleStatus: 'AVAILABLE', _count: { _all: 2 } }, { vehicleTypeId: 'van', vehicleStatus: 'MAINTENANCE', _count: { _all: 1 } }] as never);
    expect(await service.booking('admin')).toMatchObject({ totalBookings: 5, underReview: 2, fleet: [{ total: 3, operational: 2 }] });
    expect(tx.vehicle.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { isDeleted: false } }));
    expect(tx.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 6, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }));
  });
  it('keeps decimal totals exact and excludes paid evidence from unpaid quotes', async () => {
    const { tx, service } = setup();
    tx.payment.aggregate.mockResolvedValue({ _sum: { amount: new Prisma.Decimal('900719925474099.91') }, _count: { _all: 4 } } as never);
    const result = await service.accounting('admin');
    expect(result.grossCollections).toBe('900719925474099.91');
    expect(tx.payment.aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: { currency: 'PHP', paymentStatus: { in: ['PAID','CONFIRMED','REFUNDED'] }, paidAt: { not: null } } }));
    expect(tx.booking.aggregate.mock.calls[0][0]).toMatchObject({ where: { bookingStatus: 'AWAITING_PAYMENT', payments: { none: { OR: expect.arrayContaining([{ paidAt: { not: null } }]) } } } });
    expect(tx.booking.aggregate.mock.calls[1][0]).toMatchObject({ where: { paymentDueAt: { lte: result.asOf } } });
    expect(tx.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 6, select: expect.not.objectContaining({ providerReference: true, booking: true }) }));
  });
});
