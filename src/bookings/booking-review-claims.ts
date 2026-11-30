import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { BookingStatus, UserRole } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { requireStaffOperator } from '../common/staff-operator.js';

export const reviewClaimInclude = { claimedBy: { select: { firstName: true, lastName: true } } } as const;
export type ReviewClaimOperation = 'claim' | 'release' | 'takeover';

export async function manageReviewClaim(prisma: PrismaService, actorUserId: string, bookingId: string, operation: ReviewClaimOperation, expectedVersion: number, reason?: string) {
  return prisma.$transaction(async tx => {
    const actor = await requireStaffOperator(tx, actorUserId);
    if (operation === 'takeover' && actor.role !== UserRole.ADMIN) throw new ForbiddenException('Only an Administrator may take over a review');
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new BadRequestException('A valid claim version is required');
    if (operation !== 'claim' && (!reason?.trim() || reason.trim().length > 2000)) throw new BadRequestException('A release or takeover reason is required');
    await tx.$queryRaw`SELECT booking_id FROM public.booking WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;
    const booking = await tx.booking.findUnique({ where: { id: bookingId }, select: { bookingStatus: true } });
    if (!booking) throw new NotFoundException('Booking review not found');
    if (booking.bookingStatus !== BookingStatus.BOOKING_REVIEW) throw new ConflictException('This review has already been resolved');
    const current = await tx.bookingReviewClaim.findUnique({ where: { bookingId }, include: reviewClaimInclude });
    const empty = { bookingId, version: 0, claimedByUserId: null, claimedAt: null, claimedBy: null };
    // Repeated actions on an already reached state have no new side effects.
    if (operation === 'release' && !current?.claimedByUserId) return current ?? empty;
    if (operation !== 'release' && current?.claimedByUserId === actorUserId) return current;
    if ((current?.version ?? 0) !== expectedVersion) throw new ConflictException('The handler changed. Reload the review before continuing');
    if (operation === 'claim' && current?.claimedByUserId) throw new ConflictException('Another operator is handling this review');
    if (operation === 'takeover' && !current?.claimedByUserId) throw new ConflictException('This review is unclaimed. Use the claim action');
    if (operation === 'release' && current?.claimedByUserId !== actorUserId && actor.role !== UserRole.ADMIN) throw new ForbiddenException('Only the handler or an Administrator may release this review');
    const version = (current?.version ?? 0) + 1;
    const claimedByUserId = operation === 'release' ? null : actorUserId;
    const claimedAt = claimedByUserId ? new Date() : null;
    const next = await tx.bookingReviewClaim.upsert({
      where: { bookingId },
      create: { bookingId, version, claimedByUserId, claimedAt },
      update: { version, claimedByUserId, claimedAt },
      include: reviewClaimInclude,
    });
    await tx.bookingReviewEvent.create({ data: {
      bookingId, actorUserId,
      action: operation === 'claim' ? 'REVIEW_CLAIMED' : operation === 'release' ? 'REVIEW_RELEASED' : 'REVIEW_TAKEN_OVER',
      snapshot: { claimVersion: version, previousHandlerUserId: current?.claimedByUserId ?? null, handlerUserId: claimedByUserId, reason: reason?.trim() ?? null },
    } });
    return next;
  }, { timeout: 15_000 });
}

export async function requireReviewClaim(tx: Prisma.TransactionClient, bookingId: string, actorUserId: string) {
  const current = await tx.bookingReviewClaim.findUnique({ where: { bookingId } });
  if (current?.claimedByUserId !== actorUserId) throw new ConflictException('Claim this review before changing it. Another operator may already be handling it');
}

export async function releaseResolvedReviewClaim(tx: Prisma.TransactionClient, bookingId: string, actorUserId: string) {
  const current = await tx.bookingReviewClaim.findUnique({ where: { bookingId } });
  if (!current?.claimedByUserId) return;
  const version = current.version + 1;
  await tx.bookingReviewClaim.update({ where: { bookingId }, data: { claimedByUserId: null, claimedAt: null, version } });
  await tx.bookingReviewEvent.create({ data: { bookingId, actorUserId, action: 'REVIEW_RELEASED', snapshot: { claimVersion: version, previousHandlerUserId: current.claimedByUserId, handlerUserId: null, reason: 'Review resolved' } } });
}
