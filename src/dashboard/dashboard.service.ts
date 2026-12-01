import { Injectable } from '@nestjs/common';
import { readStaffOperator, requireStaffOperator } from '../common/staff-operator.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  BookingStatus,
  PaymentChannel,
  PaymentStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

const verified = ['PAID', 'CONFIRMED', 'REFUNDED'] as const;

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
  booking(actorUserId: string) {
    return this.prisma.$transaction(async tx => {
      await readStaffOperator(tx, actorUserId);
      const asOf = new Date();
      const [states, upcomingTrips, fleet, recentBookings, pendingAssignments, vehicleStates] = await Promise.all([
        tx.booking.groupBy({ by: ['bookingStatus'], _count: { _all: true } }),
        tx.booking.count({ where: { bookingStatus: { in: ['CONFIRMED', 'DISPATCHED'] }, startDatetime: { gte: asOf } } }),
        tx.vehicleType.findMany({ orderBy: { vehicleType: 'asc' }, select: {
          id: true, vehicleType: true,
        } }),
        tx.booking.findMany({ take: 6, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: {
          id: true, bookingType: true, bookingStatus: true, startDatetime: true, endDatetime: true,
          passengerCount: true, salesChannel: true, tourPackage: { select: { packageName: true } },
          vehicleType: { select: { vehicleType: true } },
          stops: { where: { stopType: { in: ['PICKUP', 'DROPOFF'] } }, orderBy: { sequenceNumber: 'asc' }, select: { locationName: true } },
        } }),
        tx.assignmentRequest.count({ where: { completedAt: null, booking: { bookingStatus: { in: ['PAID_AWAITING_ASSIGNMENT', 'RECOVERY_REQUIRED'] } } } }),
        tx.vehicle.groupBy({ by: ['vehicleTypeId', 'vehicleStatus'], where: { isDeleted: false }, _count: { _all: true } }),
      ]);
      const counts = Object.fromEntries(states.map(row => [row.bookingStatus, row._count._all]));
      return {
        asOf, totalBookings: states.reduce((sum, row) => sum + row._count._all, 0),
        underReview: counts.BOOKING_REVIEW ?? 0, awaitingPayment: counts.AWAITING_PAYMENT ?? 0,
        cancelled: counts.CANCELLED ?? 0, upcomingTrips, pendingAssignments,
        fleet: fleet.map(type => ({ id: type.id, name: type.vehicleType,
          total: vehicleStates.filter(row => row.vehicleTypeId === type.id).reduce((sum, row) => sum + row._count._all, 0),
          operational: vehicleStates.find(row => row.vehicleTypeId === type.id && row.vehicleStatus === 'AVAILABLE')?._count._all ?? 0 })),
        recentBookings: recentBookings.map(({ tourPackage, vehicleType, stops, ...row }) => ({ ...row,
          route: tourPackage?.packageName ?? stops.map(stop => stop.locationName).join(' → '), vehicleType: vehicleType.vehicleType })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  accounting(actorUserId: string) {
    return this.prisma.$transaction(async tx => {
      await readStaffOperator(tx, actorUserId);
      const asOf = new Date();
      const unpaid = { bookingStatus: 'AWAITING_PAYMENT' as const, payments: { none: {
        OR: [{ paymentStatus: { in: [...verified] } }, { paidAt: { not: null } }],
      } } };
      const [collections, outstanding, overdue, refundRequests, pendingReceipts, pendingAssignments, recentPayments, followUp] = await Promise.all([
        tx.payment.aggregate({ where: { currency: 'PHP', paymentStatus: { in: [...verified] }, paidAt: { not: null } }, _sum: { amount: true }, _count: { _all: true } }),
        tx.booking.aggregate({ where: unpaid, _sum: { finalQuotedPrice: true }, _count: { _all: true } }),
        tx.booking.aggregate({ where: { ...unpaid, paymentDueAt: { lte: asOf } }, _sum: { finalQuotedPrice: true }, _count: { _all: true } }),
        tx.refund.count({ where: { refundStatus: 'REQUESTED' } }),
        tx.payment.count({ where: { paymentChannel: 'MANUAL', paymentStatus: 'PENDING' } }),
        tx.assignmentRequest.count({ where: { completedAt: null, booking: { bookingStatus: { in: ['PAID_AWAITING_ASSIGNMENT', 'RECOVERY_REQUIRED'] } } } }),
        tx.payment.findMany({ where: { currency: 'PHP' }, take: 6, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: {
          id: true, bookingId: true, amount: true, currency: true, paymentStatus: true, paymentMethod: true, createdAt: true,
        } }),
        tx.booking.findMany({ where: unpaid, take: 6, orderBy: [{ paymentDueAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], select: {
          id: true, finalQuotedPrice: true, paymentDueAt: true, startDatetime: true,
        } }),
      ]);
      return {
        asOf, grossCollections: (collections._sum.amount ?? new Prisma.Decimal(0)).toFixed(2), verifiedPayments: collections._count._all,
        outstandingBalance: (outstanding._sum.finalQuotedPrice ?? new Prisma.Decimal(0)).toFixed(2), unpaidBookings: outstanding._count._all,
        overdueBalance: (overdue._sum.finalQuotedPrice ?? new Prisma.Decimal(0)).toFixed(2), overdueBookings: overdue._count._all,
        refundRequests, pendingReceipts, pendingAssignments,
        recentPayments: recentPayments.map(row => ({ ...row, amount: row.amount.toFixed(2) })),
        followUp: followUp.map(({ finalQuotedPrice, ...row }) => ({ ...row, outstandingBalance: finalQuotedPrice.toFixed(2) })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}
