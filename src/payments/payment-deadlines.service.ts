import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type PaymentStatus as PaymentState } from '../generated/prisma/client.js';
import { AccountStatus, AssignmentStatus, BookingSalesChannel, BookingStatus, CancellationCategory, CancellationStatus, EmploymentStatus, NotificationType, PaymentStatus, UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertBookingTransition } from '../bookings/booking-transition.policy.js';
import { expireVerifiedTestCheckout } from './paymongo-client.js';
import { PaymongoService } from './paymongo.service.js';

const include = { paymongoCheckout: true, payments: true, cancellation: true, assignmentRequest: true, assignments: true } satisfies Prisma.BookingInclude;
type Candidate = Prisma.BookingGetPayload<{ include: typeof include }>;
type Result = 'CANCELLED' | 'REVIEW' | 'SKIPPED';
const funds = (status: PaymentState, paidAt: Date | null) => paidAt !== null || status === PaymentStatus.PAID || status === PaymentStatus.CONFIRMED || status === PaymentStatus.REFUNDED;

export function deadlineOptIn(snapshot: unknown): boolean {
  return typeof snapshot === 'object' && snapshot !== null && !Array.isArray(snapshot) && (snapshot as Record<string, unknown>).automaticCancellationEnabled === true;
}

@Injectable()
export class PaymentDeadlinesService {
  constructor(private readonly prisma: PrismaService, private readonly paymongo: PaymongoService) {}

  async process(limit = 20, execute = false, cursor?: string) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (cursor !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cursor))) throw new BadRequestException('Use a limit from 1 to 100 and a valid cursor');
    if (execute && process.env.PAYMENT_DEADLINE_WORKER_ENABLED !== 'true') throw new BadRequestException('Payment deadline execution is disabled');
    const rows = await this.prisma.booking.findMany({ where: { bookingStatus: BookingStatus.AWAITING_PAYMENT, salesChannel: BookingSalesChannel.ONLINE, paymentDueAt: { lte: new Date() }, ...(cursor ? { id: { gt: cursor } } : {}) }, orderBy: { id: 'asc' }, take: limit + 1, select: { id: true } });
    const selected = rows.slice(0, limit);
    const counts = { scanned: selected.length, cancelled: 0, review: 0, skipped: 0, errors: 0, dryRun: !execute, nextCursor: rows.length > limit ? selected.at(-1)?.id ?? null : null };
    if (!execute) return counts;
    for (const row of selected) {
      try {
        const result = await this.processOne(row.id);
        if (result === 'CANCELLED') counts.cancelled++; else if (result === 'REVIEW') counts.review++; else counts.skipped++;
      } catch { counts.errors++; }
    }
    return counts;
  }

  private eligible(booking: Candidate | null) {
    return booking && booking.bookingStatus === BookingStatus.AWAITING_PAYMENT && booking.salesChannel === BookingSalesChannel.ONLINE && booking.paymentDueAt && booking.paymentDueAt <= new Date() && deadlineOptIn(booking.paymentPolicySnapshot) && !booking.cancellation && !booking.assignmentRequest && !booking.assignments.some(row => row.assignmentStatus === AssignmentStatus.ASSIGNED);
  }

  private safePayment(booking: Candidate) {
    if (booking.payments.some(row => funds(row.paymentStatus, row.paidAt))) return false;
    const checkout = booking.paymongoCheckout;
    if (!checkout) return booking.payments.length === 0;
    if (!checkout.sessionId || booking.payments.length !== 1) return false;
    const payment = booking.payments[0];
    return payment.provider === 'paymongo:test' && payment.providerReference === checkout.sessionId && payment.paymentChannel === 'ONLINE' && (payment.paymentStatus === PaymentStatus.PENDING || payment.paymentStatus === PaymentStatus.EXPIRED);
  }

  private async processOne(id: string): Promise<Result> {
    const initial = await this.prisma.booking.findUnique({ where: { id }, include });
    if (!this.eligible(initial)) return 'SKIPPED';
    if (!this.safePayment(initial!)) return 'REVIEW';
    const sessionId = initial!.paymongoCheckout?.sessionId ?? null;
    if (sessionId) {
      try { await expireVerifiedTestCheckout(sessionId); }
      catch {
        // A paid race is retained by the same independently verified settlement path.
        try { await this.paymongo.reconcileDeadlineSession(sessionId); } catch { /* Uncertain or ongoing payments remain for review. */ }
        return 'REVIEW';
      }
    }
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT booking_id FROM public.booking WHERE booking_id = ${id}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUnique({ where: { id }, include });
      if (!this.eligible(booking)) return 'SKIPPED';
      if (!this.safePayment(booking!) || (booking!.paymongoCheckout?.sessionId ?? null) !== sessionId) return 'REVIEW';
      if (sessionId) {
        const payment = booking!.payments[0];
        if (payment.paymentStatus !== PaymentStatus.EXPIRED) {
          await tx.payment.update({ where: { id: payment.id }, data: { paymentStatus: PaymentStatus.EXPIRED, expiredAt: new Date(), audits: { create: { action: 'CHECKOUT_EXPIRED', actorSource: 'SYSTEM', previousState: payment.paymentStatus, nextState: PaymentStatus.EXPIRED, reason: 'Payment deadline worker independently verified provider expiry' } } } });
        } else if (!await tx.paymentAudit.findUnique({ where: { paymentId_action: { paymentId: payment.id, action: 'CHECKOUT_EXPIRED' } } })) return 'REVIEW';
      }
      assertBookingTransition(BookingStatus.AWAITING_PAYMENT, BookingStatus.CANCELLED);
      const now = new Date();
      await tx.bookingCancellation.create({ data: { bookingId: id, actorSource: 'SYSTEM', cancellationReason: 'Full payment was not received by the stored deadline', cancellationCategory: CancellationCategory.PAYMENT_DEADLINE, cancellationStatus: CancellationStatus.COMPLETED, isLateCancellation: false, penaltyRate: '0.00', penaltyAmount: '0.00', reviewedAt: now, reviewNotes: 'online-payment-deadline-v1' } });
      await tx.booking.update({ where: { id }, data: { bookingStatus: BookingStatus.CANCELLED } });
      await tx.bookingTransition.create({ data: { bookingId: id, actorSource: 'SYSTEM', previousState: BookingStatus.AWAITING_PAYMENT, nextState: BookingStatus.CANCELLED, reason: 'Stored payment deadline passed; unpaid provider session closed or no checkout existed' } });
      const operators = await tx.userProfile.findMany({ where: { accountStatus: AccountStatus.ACTIVE, OR: [{ role: UserRole.ADMIN, OR: [{ staff: { is: null } }, { staff: { is: { driver: { is: null } } } }] }, { role: UserRole.STAFF, staff: { is: { employmentStatus: EmploymentStatus.ACTIVE, driver: { is: null } } } }] }, select: { userId: true } });
      await tx.notification.createMany({ data: [{ recipientUserId: booking!.customerUserId, notificationType: NotificationType.CANCELLATION, title: 'Booking cancelled after payment deadline', message: 'Full payment was not received by the stored deadline. No cancellation fee or refund was recorded.', actionUrl: `/my-bookings/${id}` }, ...operators.map(({ userId }) => ({ recipientUserId: userId, notificationType: NotificationType.CANCELLATION, title: 'Unpaid online booking cancelled', message: 'The stored deadline passed. Payment and cancellation evidence are retained.', actionUrl: '/accounting/deadlines' }))] });
      return 'CANCELLED';
    }, { timeout: 15_000 });
  }
}
