import { describe, expect, it, vi } from 'vitest';
import { manageReviewClaim, releaseResolvedReviewClaim, requireReviewClaim } from '../../src/bookings/booking-review-claims.js';
import { AccountStatus, BookingStatus, EmploymentStatus, UserRole } from '../../src/generated/prisma/enums.js';

function setup(role: UserRole = UserRole.STAFF, owner: string | null = null, version = 0) {
  const tx = {
    $queryRaw: vi.fn(),
    userProfile: { findUnique: vi.fn().mockResolvedValue({ role, accountStatus: AccountStatus.ACTIVE, staff: { employmentStatus: EmploymentStatus.ACTIVE, driver: null } }) },
    booking: { findUnique: vi.fn().mockResolvedValue({ bookingStatus: BookingStatus.BOOKING_REVIEW }) },
    bookingReviewClaim: { findUnique: vi.fn().mockResolvedValue(version ? { version, claimedByUserId: owner } : null), upsert: vi.fn().mockResolvedValue({ version: version + 1, claimedByUserId: 'actor' }), update: vi.fn() },
    bookingReviewEvent: { create: vi.fn() },
  };
  const prisma = { $transaction: (work: (value: typeof tx) => unknown) => work(tx) };
  return { tx, prisma, command: (operation: 'claim' | 'release' | 'takeover', expectedVersion = version, reason?: string) => manageReviewClaim(prisma as never, 'actor', 'booking', operation, expectedVersion, reason) };
}

describe('Booking Review queue claims', () => {
  it('claims an unclaimed review and appends actor/version evidence without allocating resources', async () => {
    const { tx, command } = setup();
    await command('claim');
    expect(tx.bookingReviewClaim.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ version: 1, claimedByUserId: 'actor' }) }));
    expect(tx.bookingReviewEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'REVIEW_CLAIMED', actorUserId: 'actor', snapshot: expect.objectContaining({ claimVersion: 1 }) }) });
    expect(tx).not.toHaveProperty('bookingAssignment');
  });
  it('does not steal a claim or accept a stale version', async () => {
    const { tx, command } = setup(UserRole.STAFF, 'other', 2);
    await expect(command('claim')).rejects.toMatchObject({ status: 409 });
    await expect(command('release', 1, 'Synthetic handover')).rejects.toMatchObject({ status: 409 });
    expect(tx.bookingReviewClaim.upsert).not.toHaveBeenCalled();
  });
  it('replays a claim already owned by the actor without duplicate evidence', async () => {
    const { tx, command } = setup(UserRole.STAFF, 'actor', 1);
    await expect(command('claim', 0)).resolves.toMatchObject({ version: 1 });
    expect(tx.bookingReviewClaim.upsert).not.toHaveBeenCalled();
    expect(tx.bookingReviewEvent.create).not.toHaveBeenCalled();
  });
  it('releases an owned claim with a reason and permits no-op replay when already unclaimed', async () => {
    const { tx, command } = setup(UserRole.STAFF, 'actor', 1);
    await command('release', 1, 'End of shift');
    expect(tx.bookingReviewClaim.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { version: 2, claimedByUserId: null, claimedAt: null } }));
    const released = setup(UserRole.STAFF, null, 2);
    await expect(released.command('release', 1, 'End of shift')).resolves.toMatchObject({ version: 2, claimedByUserId: null });
    expect(released.tx.bookingReviewEvent.create).not.toHaveBeenCalled();
  });
  it('allows only Admin takeover or release of another handler and requires reasons', async () => {
    const staff = setup(UserRole.STAFF, 'other', 1);
    await expect(staff.command('release', 1, 'Unavailable handler')).rejects.toMatchObject({ status: 403 });
    await expect(staff.command('takeover', 1, 'Unavailable handler')).rejects.toMatchObject({ status: 403 });
    const admin = setup(UserRole.ADMIN, 'other', 1);
    await expect(admin.command('takeover', 1, ' ')).rejects.toMatchObject({ status: 400 });
    await admin.command('takeover', 1, 'Unavailable handler');
    expect(admin.tx.bookingReviewEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'REVIEW_TAKEN_OVER' }) });
  });
  it('rejects resolved reviews and ineligible operators', async () => {
    const resolved = setup(); resolved.tx.booking.findUnique.mockResolvedValue({ bookingStatus: BookingStatus.CANCELLED });
    await expect(resolved.command('claim')).rejects.toMatchObject({ status: 409 });
    await expect(setup(UserRole.CUSTOMER).command('claim')).rejects.toMatchObject({ status: 403 });
  });
  it('gates review mutations on the current handler and releases on Customer resolution', async () => {
    const { tx } = setup(UserRole.STAFF, 'actor', 1);
    await requireReviewClaim(tx as never, 'booking', 'actor');
    await expect(requireReviewClaim(tx as never, 'booking', 'other')).rejects.toMatchObject({ status: 409 });
    await releaseResolvedReviewClaim(tx as never, 'booking', 'customer');
    expect(tx.bookingReviewClaim.update).toHaveBeenCalledWith({ where: { bookingId: 'booking' }, data: { version: 2, claimedByUserId: null, claimedAt: null } });
    expect(tx.bookingReviewEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'customer', action: 'REVIEW_RELEASED' }) });
  });
});
