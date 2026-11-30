import { describe, expect, it, vi } from 'vitest';
import { BookingReviewsService } from '../../src/bookings/booking-reviews.service.js';
import { BookingReviewDecision } from '../../src/bookings/dto/booking-review-decision.dto.js';
import { AccountStatus, BookingStatus, EmploymentStatus, UserRole } from '../../src/generated/prisma/enums.js';

const offer = { expectedVersion: 1, customerTerms: ' Pickup included ', vehicleModel: 'Synthetic van', plateNumber: 'test', vehicleProvider: 'Synthetic provider', driverName: 'Synthetic Driver', driverContact: 'Synthetic contact', agreedCost: 1000 };
function setup(customer = false) {
  const tx = {
    bookingReviewClaim: { findUnique: vi.fn().mockResolvedValue({ version: 1, claimedByUserId: 'staff' }), update: vi.fn() },
    $queryRaw: vi.fn(),
    userProfile: { findUnique: vi.fn().mockResolvedValue({ role: customer ? UserRole.CUSTOMER : UserRole.STAFF, accountStatus: AccountStatus.ACTIVE, staff: customer ? null : { id: 'staff', employmentStatus: EmploymentStatus.ACTIVE, driver: null } }), findMany: vi.fn().mockResolvedValue([]) },
    booking: { findUnique: vi.fn().mockResolvedValue({ id: 'booking', customerUserId: 'customer', vehicleTypeId: 'type', finalQuotedPrice: '1200.00', bookingStatus: BookingStatus.BOOKING_REVIEW }), findFirst: vi.fn().mockResolvedValue({ id: 'booking', finalQuotedPrice: '1200.00', bookingStatus: BookingStatus.BOOKING_REVIEW, outsourcedDetails: { id: 'offer', version: 2 } }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    outsourcedDetails: { findUnique: vi.fn().mockResolvedValue({ version: 1 }), upsert: vi.fn().mockResolvedValue({ version: 2 }) },
    bookingReviewEvent: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
    bookingTransition: { create: vi.fn() }, notification: { create: vi.fn(), createMany: vi.fn() },
  };
  const service = new BookingReviewsService({ $transaction: (work: (value: typeof tx) => unknown) => work(tx) } as never);
  return { tx, service };
}

describe('Versioned review consent', () => {
  it('appends the normalized snapshot for the next offer revision', async () => {
    const { tx, service } = setup();
    await service.recordOutsourcedDetails('staff', 'booking', offer);
    expect(tx.bookingReviewEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'OFFER_RECORDED', offerVersion: 2, actorUserId: 'staff', snapshot: expect.objectContaining({ customerTerms: 'Pickup included', agreedCost: '1000.00', customerQuotedPrice: '1200.00', plateNumber: 'TEST' }) }) });
    expect(tx.outsourcedDetails.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ version: 2 }) }));
  });

  it('rejects an outdated Staff edit before any writes or notifications', async () => {
    const { tx, service } = setup();
    await expect(service.recordOutsourcedDetails('staff', 'booking', { ...offer, expectedVersion: 0 })).rejects.toMatchObject({ status: 409 });
    expect(tx.outsourcedDetails.upsert).not.toHaveBeenCalled();
    expect(tx.bookingReviewEvent.create).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it.each([undefined, 1])('rejects Customer consent for outdated or missing version %s', async offerVersion => {
    const { tx, service } = setup(true);
    await expect(service.decide('customer', 'booking', { decision: BookingReviewDecision.APPROVE, ...(offerVersion === undefined ? {} : { offerVersion }) })).rejects.toMatchObject({ status: 409 });
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
    expect(tx.bookingReviewEvent.create).not.toHaveBeenCalled();
  });

  it('replays the same recorded decision even after later booking progress without another mutation', async () => {
    const { tx, service } = setup(true);
    tx.booking.findFirst.mockResolvedValue({ id: 'booking', finalQuotedPrice: '1200.00', bookingStatus: BookingStatus.CONFIRMED, outsourcedDetails: { id: 'offer', version: 2 } });
    tx.bookingReviewEvent.findFirst.mockResolvedValue({ action: 'CUSTOMER_APPROVED', offerVersion: 2, nextState: BookingStatus.AWAITING_PAYMENT });
    await expect(service.decide('customer', 'booking', { decision: BookingReviewDecision.APPROVE, offerVersion: 2 })).resolves.toEqual({ bookingId: 'booking', bookingStatus: BookingStatus.AWAITING_PAYMENT });
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
    expect(tx.bookingReviewEvent.create).not.toHaveBeenCalled();
    expect(tx.bookingTransition.create).not.toHaveBeenCalled();
  });

  it('rejects a conflicting retry of an already recorded decision', async () => {
    const { tx, service } = setup(true);
    tx.bookingReviewEvent.findFirst.mockResolvedValue({ action: 'CUSTOMER_APPROVED', offerVersion: 2, nextState: BookingStatus.AWAITING_PAYMENT });
    await expect(service.decide('customer', 'booking', { decision: BookingReviewDecision.REJECT, offerVersion: 2 })).rejects.toMatchObject({ status: 409 });
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
  });

  it('records a withdrawal without inventing an offer version', async () => {
    const { tx, service } = setup(true);
    tx.booking.findFirst.mockResolvedValue({ id: 'booking', finalQuotedPrice: '1200.00', bookingStatus: BookingStatus.BOOKING_REVIEW, outsourcedDetails: null });
    await expect(service.decide('customer', 'booking', { decision: BookingReviewDecision.REJECT })).resolves.toEqual({ bookingId: 'booking', bookingStatus: BookingStatus.CANCELLED });
    expect(tx.bookingReviewEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ offerVersion: null, action: 'CUSTOMER_REJECTED' }) });
  });
});
