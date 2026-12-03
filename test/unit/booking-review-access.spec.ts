import { describe, expect, it, vi } from 'vitest';
import { AccountStatus, BookingStatus, EmploymentStatus, UserRole } from '../../src/generated/prisma/enums.js';
import { BookingReviewsService } from '../../src/bookings/booking-reviews.service.js';
import { BookingReviewDecision } from '../../src/bookings/dto/booking-review-decision.dto.js';

const staff = { role: UserRole.STAFF, accountStatus: AccountStatus.ACTIVE, staff: { id: 'staff', employmentStatus: EmploymentStatus.ACTIVE, driver: null } };
const customer = { role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE, staff: null };
const offer = { expectedVersion: 0, customerTerms: 'Synthetic customer terms', vehicleModel: 'Synthetic van', plateNumber: 'TEST', vehicleProvider: 'Synthetic provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 };
function setup(actor: object = staff, status: BookingStatus = BookingStatus.BOOKING_REVIEW) {
  const booking = { id: 'booking', customerUserId: 'customer', vehicleTypeId: 'van', finalQuotedPrice: '1200.00', bookingStatus: status, outsourcedDetails: { id: 'offer', version: 1 } };
  const tx = {
    bookingReviewClaim: { findUnique: vi.fn().mockResolvedValue({ version: 1, claimedByUserId: 'admin' }), update: vi.fn() },
      bookingReviewEvent: { create: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn(), userProfile: { findUnique: vi.fn().mockResolvedValue(actor), findMany: vi.fn().mockResolvedValue([]) },
    booking: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(booking), findFirst: vi.fn().mockResolvedValue(booking), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    outsourcedDetails: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn().mockResolvedValue({ id: 'offer' }) },
    notification: { create: vi.fn(), createMany: vi.fn() }, bookingTransition: { create: vi.fn() },
  };
  const prisma = { $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
  return { tx, prisma, service: new BookingReviewsService(prisma as never) };
}

describe('Booking Review command isolation', () => {
  it('does not convert a payment-deadline review into an outsourced offer or Customer payment approval', async () => {
    const { tx, service } = setup();
    const booking = { id: 'booking', customerUserId: 'customer', bookingStatus: BookingStatus.BOOKING_REVIEW, paymentPolicySnapshot: { requiresPaymentReview: true }, outsourcedDetails: { id: 'offer', version: 1 } };
    tx.booking.findUnique.mockResolvedValue(booking as never);
    await expect(service.recordOutsourcedDetails('staff', 'booking', offer)).rejects.toMatchObject({ status: 409 });
    expect(tx.outsourcedDetails.upsert).not.toHaveBeenCalled();
    tx.userProfile.findUnique.mockResolvedValue(customer);
    tx.booking.findFirst.mockResolvedValue(booking as never);
    await expect(service.decide('customer', 'booking', { offerVersion: 1, decision: BookingReviewDecision.APPROVE })).rejects.toMatchObject({ status: 409 });
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
  });
  for (const actor of [customer, { ...staff, accountStatus: AccountStatus.INACTIVE }, { ...staff, staff: { ...staff.staff, driver: {} } }]) {
    it(`denies ineligible operator ${actor.role}/${actor.accountStatus}/${Boolean(actor.staff?.driver)} before review reads or writes`, async () => {
      const { tx, service } = setup(actor);
      for (const action of [() => service.listPending('actor'), () => service.findPending('actor', 'booking'), () => service.recordOutsourcedDetails('actor', 'booking', offer), () => service.rejectByStaff('actor', 'booking', 'Synthetic reason')]) {
        await expect(action()).rejects.toMatchObject({ status: 403 });
      }
      expect(tx.booking.findMany).not.toHaveBeenCalled(); expect(tx.booking.findFirst).not.toHaveBeenCalled();
      expect(tx.booking.findUnique).not.toHaveBeenCalled(); expect(tx.outsourcedDetails.upsert).not.toHaveBeenCalled();
    });
  }

  it('locks the booking before reading and never replaces an offer after review resolution', async () => {
    const { tx, service } = setup(staff, BookingStatus.AWAITING_PAYMENT);
    await expect(service.recordOutsourcedDetails('staff', 'booking', offer)).rejects.toMatchObject({ status: 400 });
    expect(tx.$queryRaw.mock.calls[2][0].join('')).toContain('FOR UPDATE');
    expect(tx.$queryRaw.mock.invocationCallOrder[2]).toBeLessThan(tx.booking.findUnique.mock.invocationCallOrder[0]!);
    expect(tx.outsourcedDetails.upsert).not.toHaveBeenCalled(); expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it('keeps Customer access and booking ownership inside the locked transaction', async () => {
    const { tx, prisma, service } = setup(customer);
    await service.decide('customer', 'booking', { offerVersion: 1, decision: BookingReviewDecision.APPROVE });
    expect(tx.booking.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'booking', customerUserId: 'customer' } }));
    expect(tx.$queryRaw.mock.calls[2][0].join('')).toContain('customer_user_id');
    expect(tx.$queryRaw.mock.invocationCallOrder[2]).toBeLessThan(tx.booking.findFirst.mock.invocationCallOrder[0]!);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 15_000 });
  });

  it('denies a Driver-linked Customer before reading a review', async () => {
    const { tx, service } = setup({ ...customer, staff: { driver: {} } });
    await expect(service.decide('driver', 'booking', { offerVersion: 1, decision: BookingReviewDecision.REJECT })).rejects.toMatchObject({ status: 403 });
    expect(tx.booking.findFirst).not.toHaveBeenCalled();
  });

  it('does not allow a Customer to decide a booking returned outside their ownership filter', async () => {
    const { tx, service } = setup(customer); tx.booking.findFirst.mockResolvedValue(null as never);
    await expect(service.decide('other-customer', 'booking', { offerVersion: 1, decision: BookingReviewDecision.APPROVE })).rejects.toMatchObject({ status: 404 });
    expect(tx.booking.updateMany).not.toHaveBeenCalled(); expect(tx.bookingTransition.create).not.toHaveBeenCalled();
  });

  it('allows a non-driver Admin to read and reject while requiring a Staff profile to record an offer', async () => {
    const { service } = setup({ role: UserRole.ADMIN, accountStatus: AccountStatus.ACTIVE, staff: null });
    await expect(service.listPending('admin')).resolves.toEqual([]);
    await expect(service.findPending('admin', 'booking')).resolves.toMatchObject({ id: 'booking' });
    await expect(service.recordOutsourcedDetails('admin', 'booking', offer)).rejects.toMatchObject({ status: 403 });
    await expect(service.rejectByStaff('admin', 'booking', 'Synthetic unavailable transport')).resolves.toMatchObject({ bookingStatus: BookingStatus.REJECTED });
  });

  it('does not notify or write transition evidence when a competing resolution already won', async () => {
    const { tx, service } = setup(customer);
    tx.booking.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.decide('customer', 'booking', { offerVersion: 1, decision: BookingReviewDecision.APPROVE })).rejects.toMatchObject({ status: 400 });
    expect(tx.bookingTransition.create).not.toHaveBeenCalled(); expect(tx.notification.createMany).not.toHaveBeenCalled();
  });

  it('requires a nonblank Staff close reason and external resource fields', async () => {
    const { tx, service } = setup();
    await expect(service.rejectByStaff('staff', 'booking', '   ')).rejects.toMatchObject({ status: 400 });
    await expect(service.recordOutsourcedDetails('staff', 'booking', { ...offer, vehicleProvider: '   ' })).rejects.toMatchObject({ status: 400 });
    expect(tx.booking.updateMany).not.toHaveBeenCalled(); expect(tx.outsourcedDetails.upsert).not.toHaveBeenCalled();
  });
});
