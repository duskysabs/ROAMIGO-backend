import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  AccountStatus,
  BookingStatus,
  EmploymentStatus,
  NotificationType,
  UserRole,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertBookingTransition } from './booking-transition.policy.js';
import { withBookingAttemptStates } from './booking-command-failure.js';
import { requireStaffOperator } from '../common/staff-operator.js';
import { requiresPaymentDeadlineReview } from '../payment-policies/payment-deadline.js';
import {
  BookingReviewDecision,
  BookingReviewDecisionDto,
} from './dto/booking-review-decision.dto.js';
import { RecordOutsourcedDetailsDto } from './dto/record-outsourced-details.dto.js';
import { manageReviewClaim, releaseResolvedReviewClaim, requireReviewClaim, reviewClaimInclude, type ReviewClaimOperation } from './booking-review-claims.js';

@Injectable()
export class BookingReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  manageClaim(actorUserId: string, bookingId: string, operation: ReviewClaimOperation, expectedVersion: number, reason?: string) {
    return manageReviewClaim(this.prisma, actorUserId, bookingId, operation, expectedVersion, reason);
  }

  async listPending(actorUserId: string) {
    return this.prisma.$transaction(async tx => {
      await requireStaffOperator(tx, actorUserId);
      return tx.booking.findMany({
        where: { bookingStatus: BookingStatus.BOOKING_REVIEW },
        select: {
          id: true,
          bookingType: true,
          startDatetime: true,
          endDatetime: true,
          passengerCount: true,
          finalQuotedPrice: true,
          createdAt: true,
          paymentPolicySnapshot: true,
          reviewClaim: { include: reviewClaimInclude },
          customer: {
            select: {
              userId: true,
              firstName: true,
              lastName: true,
              phoneNumber: true,
            },
          },
          vehicleType: { select: { id: true, vehicleType: true } },
          outsourcedDetails: {
            select: {
              id: true,
              vehicleProvider: true,
              vehicleModel: true,
              plateNumber: true,
              driverName: true,
              driverContact: true,
              agreedCost: true,
              recordedAt: true,
              version: true,
              customerTerms: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
    }, { timeout: 15_000 });
  }

  async findPending(actorUserId: string, bookingId: string) {
    return this.prisma.$transaction(async tx => {
      await requireStaffOperator(tx, actorUserId);
      const booking = await tx.booking.findFirst({
        where: { id: bookingId, bookingStatus: BookingStatus.BOOKING_REVIEW },
        include: {
          customer: {
            select: {
              userId: true,
              firstName: true,
              lastName: true,
              phoneNumber: true,
            },
          },
          vehicleType: true,
          tourPackage: true,
          stops: { orderBy: { sequenceNumber: 'asc' } },
          outsourcedDetails: true,
          reviewClaim: { include: reviewClaimInclude },
          transitions: { orderBy: { occurredAt: 'asc' } },
          reviewEvents: { orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], include: { actor: { select: { firstName: true, lastName: true } } } },
        },
      });
      if (!booking) throw new NotFoundException('Booking review not found');
      return booking;
    }, { timeout: 15_000 });
  }

  async recordOutsourcedDetails(
    actorUserId: string,
    bookingId: string,
    dto: RecordOutsourcedDetailsDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const actor = await requireStaffOperator(tx, actorUserId);
      const staff = actor.staff;
      if (!staff) throw new ForbiddenException('A staff profile is required to record outsourced resources');
      if ([dto.vehicleModel, dto.plateNumber, dto.vehicleProvider, dto.driverName, dto.driverContact, dto.customerTerms].some(value => !value.trim())) {
        throw new BadRequestException('Outsourced vehicle, provider and Driver details must not be blank');
      }
      await this.lockReview(tx, bookingId);
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          customerUserId: true,
          vehicleTypeId: true,
          finalQuotedPrice: true,
          bookingStatus: true,
          paymentPolicySnapshot: true,
        },
      });
      if (!booking) throw new NotFoundException('Booking review not found');
      if (requiresPaymentDeadlineReview(booking.paymentPolicySnapshot)) throw new ConflictException('This request needs payment deadline review, not an outsourced offer. Discuss a new eligible schedule with the Customer.');
      if (booking.bookingStatus !== BookingStatus.BOOKING_REVIEW) {
        throw new BadRequestException('Booking is not awaiting staff review');
      }

      await requireReviewClaim(tx, bookingId, actorUserId);
      const previous = await tx.outsourcedDetails.findUnique({ where: { bookingId } });
      if (!Number.isSafeInteger(dto.expectedVersion) || dto.expectedVersion !== (previous?.version ?? 0)) {
        throw new ConflictException({ code: 'STALE_REVIEW_OFFER', message: 'The offer changed. Reload the review before saving.' });
      }
      const version = (previous?.version ?? 0) + 1;
      const customerTerms = dto.customerTerms.trim();
      const recordedAt = new Date();
      const details = await tx.outsourcedDetails.upsert({
        where: { bookingId },
        create: {
          version, customerTerms,
          bookingId,
          vehicleTypeId: booking.vehicleTypeId,
          vehicleModel: dto.vehicleModel.trim(),
          plateNumber: dto.plateNumber.trim().toUpperCase(),
          vehicleProvider: dto.vehicleProvider.trim(),
          driverName: dto.driverName.trim(),
          driverContact: dto.driverContact.trim(),
          agreedCost: dto.agreedCost,
          recordedByStaffId: staff.id,
          recordedAt,
        },
        update: {
          version, customerTerms,
          vehicleTypeId: booking.vehicleTypeId,
          vehicleModel: dto.vehicleModel.trim(),
          plateNumber: dto.plateNumber.trim().toUpperCase(),
          vehicleProvider: dto.vehicleProvider.trim(),
          driverName: dto.driverName.trim(),
          driverContact: dto.driverContact.trim(),
          agreedCost: dto.agreedCost,
          recordedByStaffId: staff.id,
          recordedAt,
        },
      });

      await tx.bookingReviewEvent.create({ data: {
        bookingId, actorUserId, action: 'OFFER_RECORDED', offerVersion: version,
        snapshot: {
          vehicleModel: dto.vehicleModel.trim(), plateNumber: dto.plateNumber.trim().toUpperCase(),
          vehicleProvider: dto.vehicleProvider.trim(), driverName: dto.driverName.trim(), driverContact: dto.driverContact.trim(),
          agreedCost: dto.agreedCost.toFixed(2), customerQuotedPrice: booking.finalQuotedPrice.toString(),
          customerTerms, recordedAt: recordedAt.toISOString(),
        },
      } });
      await tx.notification.create({
        data: {
          recipientUserId: booking.customerUserId,
          notificationType: NotificationType.BOOKING,
          title: 'Outsourced transport is ready for review',
          message:
            'Staff recorded an outsourced vehicle and driver for your booking. Review the details and approve or reject the offer.',
          actionUrl: `/my-bookings/${booking.id}`,
        },
      });

      return details;
    }, { timeout: 15_000 });
  }

  async rejectByStaff(actorUserId: string, bookingId: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      await requireStaffOperator(tx, actorUserId);
      if (!reason.trim()) throw new BadRequestException('A rejection reason is required');
      await this.lockReview(tx, bookingId);
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { id: true, customerUserId: true, bookingStatus: true },
      });
      if (!booking) throw new NotFoundException('Booking review not found');
      if (booking.bookingStatus !== BookingStatus.BOOKING_REVIEW) {
        throw withBookingAttemptStates(new BadRequestException('Booking is not awaiting staff review'), booking.bookingStatus, BookingStatus.REJECTED);
      }

      await requireReviewClaim(tx, bookingId, actorUserId);
      assertBookingTransition(booking.bookingStatus, BookingStatus.REJECTED);
      const changed = await tx.booking.updateMany({
        where: { id: bookingId, bookingStatus: BookingStatus.BOOKING_REVIEW },
        data: { bookingStatus: BookingStatus.REJECTED },
      });
      if (changed.count !== 1) {
        throw withBookingAttemptStates(new BadRequestException('Booking review was already resolved'), booking.bookingStatus, BookingStatus.REJECTED);
      }

      await tx.bookingTransition.create({
        data: {
          bookingId,
          actorUserId,
          previousState: BookingStatus.BOOKING_REVIEW,
          nextState: BookingStatus.REJECTED,
          reason: reason.trim(),
        },
      });
      await tx.bookingReviewEvent.create({ data: { bookingId, actorUserId, action: 'STAFF_REJECTED', nextState: BookingStatus.REJECTED } });
      await releaseResolvedReviewClaim(tx, bookingId, actorUserId);
      await tx.notification.create({
        data: {
          recipientUserId: booking.customerUserId,
          notificationType: NotificationType.BOOKING,
          title: 'Booking review could not be fulfilled',
          message: reason.trim(),
          actionUrl: `/my-bookings/${bookingId}`,
        },
      });

      return { bookingId, bookingStatus: BookingStatus.REJECTED };
    }, { timeout: 15_000 });
  }

  async decide(
    customerUserId: string,
    bookingId: string,
    dto: BookingReviewDecisionDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.requireCustomer(tx, customerUserId);
      await tx.$queryRaw`SELECT booking_id FROM public.booking WHERE booking_id = ${bookingId}::uuid AND customer_user_id = ${customerUserId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findFirst({
        where: { id: bookingId, customerUserId },
        select: {
          id: true,
          bookingStatus: true,
          finalQuotedPrice: true,
          outsourcedDetails: { select: { id: true, version: true } },
          paymentPolicySnapshot: true,
        },
      });
      if (!booking) throw new NotFoundException('Booking review not found');
      const priorDecision = await tx.bookingReviewEvent.findFirst({ where: {
        bookingId, actorUserId: customerUserId, action: { in: ['CUSTOMER_APPROVED', 'CUSTOMER_REJECTED'] },
      } });
      const action = dto.decision === BookingReviewDecision.APPROVE ? 'CUSTOMER_APPROVED' : 'CUSTOMER_REJECTED';
      if (priorDecision) {
        if (priorDecision.action !== action || (priorDecision.offerVersion ?? undefined) !== dto.offerVersion) {
          throw new ConflictException('This review already has a different recorded decision');
        }
        return { bookingId, bookingStatus: priorDecision.nextState };
      }
      if (booking.bookingStatus !== BookingStatus.BOOKING_REVIEW) {
        throw withBookingAttemptStates(new BadRequestException('Booking review was already resolved'), booking.bookingStatus,
          dto.decision === BookingReviewDecision.APPROVE ? BookingStatus.AWAITING_PAYMENT : BookingStatus.CANCELLED);
      }
      if (dto.decision === BookingReviewDecision.APPROVE && requiresPaymentDeadlineReview(booking.paymentPolicySnapshot)) {
        throw new ConflictException('Payment deadline review cannot be approved as an outsourced offer. Contact Staff about an eligible schedule.');
      }
      if (
        dto.decision === BookingReviewDecision.APPROVE &&
        !booking.outsourcedDetails
      ) {
        throw new BadRequestException(
          'Outsourced vehicle and driver details have not been submitted',
        );
      }
      if (dto.offerVersion !== (booking.outsourcedDetails?.version ?? undefined)) {
        throw new ConflictException({ code: 'STALE_REVIEW_OFFER', message: 'The offer changed. Reload and review the latest offer before deciding.' });
      }

      const nextState =
        dto.decision === BookingReviewDecision.APPROVE
          ? BookingStatus.AWAITING_PAYMENT
          : BookingStatus.CANCELLED;
      assertBookingTransition(booking.bookingStatus, nextState);
      const changed = await tx.booking.updateMany({
        where: { id: bookingId, bookingStatus: BookingStatus.BOOKING_REVIEW },
        data: { bookingStatus: nextState },
      });
      if (changed.count !== 1) {
        throw new BadRequestException('Booking review was already resolved');
      }

      await tx.bookingReviewEvent.create({ data: {
        bookingId, actorUserId: customerUserId, action, offerVersion: dto.offerVersion ?? null, nextState,
        snapshot: { customerQuotedPrice: booking.finalQuotedPrice.toString() },
      } });
      await tx.bookingTransition.create({
        data: {
          bookingId,
          actorUserId: customerUserId,
          previousState: BookingStatus.BOOKING_REVIEW,
          nextState,
          reason:
            dto.decision === BookingReviewDecision.APPROVE
              ? 'Customer approved the outsourced vehicle and driver'
              : 'Customer rejected the outsourced vehicle and driver',
        },
      });
      await releaseResolvedReviewClaim(tx, bookingId, customerUserId);
      await this.notifyStaff(
        tx,
        bookingId,
        dto.decision === BookingReviewDecision.APPROVE
          ? 'Customer approved outsourced transport'
          : 'Customer rejected outsourced transport',
        dto.decision === BookingReviewDecision.APPROVE
          ? `Booking ${bookingId} is now awaiting payment.`
          : `Booking ${bookingId} was cancelled by the customer.`,
      );

      return { bookingId, bookingStatus: nextState };
    }, { timeout: 15_000 });
  }

  private async lockReview(tx: Prisma.TransactionClient, bookingId: string) {
    await tx.$queryRaw`SELECT booking_id FROM public.booking WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;
  }

  private async requireCustomer(tx: Prisma.TransactionClient, actorUserId: string) {
    await tx.$queryRaw`SELECT user_id FROM public.user_profile WHERE user_id = ${actorUserId}::uuid FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT staff_id FROM public.staff WHERE user_id = ${actorUserId}::uuid FOR UPDATE`;
    const actor = await tx.userProfile.findUnique({ where: { userId: actorUserId }, include: { staff: { include: { driver: true } } } });
    if (!actor || actor.accountStatus !== AccountStatus.ACTIVE || actor.role !== UserRole.CUSTOMER || actor.staff?.driver) {
      throw new ForbiddenException('An active Customer account is required');
    }
  }

  private async notifyStaff(
    tx: Prisma.TransactionClient,
    bookingId: string,
    title: string,
    message: string,
  ) {
    const recipients = await tx.userProfile.findMany({
      where: {
        accountStatus: AccountStatus.ACTIVE,
        OR: [
          { role: UserRole.ADMIN, OR: [{ staff: { is: null } }, { staff: { is: { driver: { is: null } } } }] },
          { role: UserRole.STAFF, staff: { is: { employmentStatus: EmploymentStatus.ACTIVE, driver: { is: null } } } },
        ],
      },
      select: { userId: true },
    });
    if (!recipients.length) return;
    await tx.notification.createMany({
      data: recipients.map(({ userId }) => ({
        recipientUserId: userId,
        notificationType: NotificationType.BOOKING,
        title,
        message,
        actionUrl: `/staff/booking-reviews/${bookingId}`,
      })),
    });
  }
}
