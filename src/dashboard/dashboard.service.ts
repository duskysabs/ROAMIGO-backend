import { Injectable } from '@nestjs/common';
import { requireStaffOperator } from '../common/staff-operator.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  BookingStatus,
  PaymentChannel,
  PaymentStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(actorUserId: string, requestedLimit = 10) {
    const limit = Math.min(Math.max(requestedLimit, 1), 50);
    const asOf = new Date();

    return this.prisma.$transaction(async (tx) => {
      await requireStaffOperator(tx, actorUserId);
      const [statusGroups, futureTrips, collection, pendingReceiptCount,
        pendingReceipts, overdueCount, overdueBookings, pendingAssignmentCount,
        assignmentRequests] = await Promise.all([
        tx.booking.groupBy({ by: ['bookingStatus'], _count: { _all: true } }),
        tx.booking.findMany({
          where: { bookingStatus: BookingStatus.DISPATCHED, startDatetime: { gte: asOf } },
          select: { id: true, startDatetime: true, endDatetime: true, passengerCount: true,
            finalQuotedPrice: true, customerUserId: true, vehicleTypeId: true },
          orderBy: [{ startDatetime: 'asc' }, { id: 'asc' }], take: limit,
        }),
        tx.payment.aggregate({
          where: { currency: 'PHP', paymentStatus: PaymentStatus.PAID, paidAt: { not: null } },
          _sum: { amount: true },
        }),
        tx.payment.count({ where: { paymentChannel: PaymentChannel.MANUAL, paymentStatus: PaymentStatus.PENDING } }),
        tx.payment.findMany({
          where: { paymentChannel: PaymentChannel.MANUAL, paymentStatus: PaymentStatus.PENDING },
          select: { id: true, bookingId: true, amount: true, currency: true, providerReference: true, createdAt: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: limit,
        }),
        tx.booking.count({ where: { bookingStatus: BookingStatus.AWAITING_PAYMENT, paymentDueAt: { lte: asOf } } }),
        tx.booking.findMany({
          where: { bookingStatus: BookingStatus.AWAITING_PAYMENT, paymentDueAt: { lte: asOf } },
          select: { id: true, paymentDueAt: true, startDatetime: true, finalQuotedPrice: true, salesChannel: true },
          orderBy: [{ paymentDueAt: 'asc' }, { id: 'asc' }], take: limit,
        }),
        tx.assignmentRequest.count({ where: { completedAt: null } }),
        tx.assignmentRequest.findMany({
          where: { completedAt: null },
          select: { bookingId: true, attempts: true, lastFailure: true, isRecovery: true, createdAt: true,
            booking: { select: { bookingStatus: true, startDatetime: true } } },
          orderBy: [{ createdAt: 'asc' }, { bookingId: 'asc' }], take: limit,
        }),
      ]);

      const statusCounts = Object.fromEntries(
        Object.values(BookingStatus).map(status => [status, 0]),
      ) as Record<BookingStatus, number>;
      for (const group of statusGroups) statusCounts[group.bookingStatus] = group._count._all;
      const gross = collection._sum.amount ?? new Prisma.Decimal(0);

      return {
        asOf,
        bookings: { statusCounts, futureDispatchedTrips: futureTrips },
        accounting: {
          verifiedGrossCollectionsPhp: gross.toFixed(2),
          pendingReceiptCount,
          pendingReceipts,
        },
        overdueUnpaid: { count: overdueCount, bookings: overdueBookings },
        assignments: { pendingCount: pendingAssignmentCount, requests: assignmentRequests },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}
