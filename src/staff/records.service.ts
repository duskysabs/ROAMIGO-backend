import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { readStaffOperator } from '../common/staff-operator.js';
import { Prisma } from '../generated/prisma/client.js';
import { BookingStatus, PaymentStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RecordsQuery } from './dto/records-query.dto.js';

type Row = { id: string; fields: Record<string, string>; bookingId?: string; startsAt?: string; endsAt?: string; status?: string };
const name = (person: { firstName: string; lastName: string }) => `${person.firstName} ${person.lastName}`;
const money = (value: Prisma.Decimal) => `PHP ${value.toFixed(2)}`;
const date = (value: Date | null) => value ? new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }).format(value) : 'Not recorded';
const sum = (values: Prisma.Decimal[]) => values.reduce((total, value) => total.plus(value), new Prisma.Decimal(0));
const paidStates: PaymentStatus[] = [PaymentStatus.PAID, PaymentStatus.CONFIRMED];
const customerSelect = { firstName: true, lastName: true, phoneNumber: true } as const;

export function bookingBalance(quote: Prisma.Decimal, payments: { amount: Prisma.Decimal; paymentStatus: string }[]) {
  const received = sum(payments.filter(payment => paidStates.includes(payment.paymentStatus as PaymentStatus)).map(payment => payment.amount));
  return { received, balance: Prisma.Decimal.max(0, quote.minus(received)) };
}

export function displayedBookingBalance(status: BookingStatus, balance: Prisma.Decimal) {
  const closed: BookingStatus[] = [BookingStatus.CANCELLED, BookingStatus.REJECTED, BookingStatus.EXPIRED];
  return closed.includes(status)
    ? 'Refer to cancellation or closure settlement'
    : money(balance);
}

export function paymentDeadlineStatus(status: BookingStatus, dueAt: Date | null, now = new Date()) {
  if (status !== BookingStatus.AWAITING_PAYMENT) return 'Not awaiting payment';
  if (!dueAt) return 'Not configured';
  if (dueAt <= now) return 'Overdue';
  return dueAt.getTime() - now.getTime() <= 3 * 86400000 ? 'Due within 3 days' : 'Upcoming';
}

@Injectable()
export class RecordsService {
  constructor(private readonly prisma: PrismaService) {}

  async booking(actorUserId: string, id: string) {
    return this.prisma.$transaction(async tx => {
      await readStaffOperator(tx, actorUserId);
      const booking = await tx.booking.findUnique({ where: { id }, select: {
        id: true, bookingStatus: true, bookingType: true, salesChannel: true, startDatetime: true, endDatetime: true,
        passengerCount: true, finalQuotedPrice: true, paymentDueAt: true, notes: true, customer: { select: customerSelect },
        stops: { orderBy: { sequenceNumber: 'asc' }, select: { locationName: true } },
        payments: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, amount: true, paymentStatus: true, paymentChannel: true, paymentMethod: true, provider: true, providerReference: true, createdAt: true, paidAt: true,
          audits: { orderBy: { occurredAt: 'asc' }, select: { action: true, reason: true, occurredAt: true } },
          refunds: { select: { id: true, refundAmount: true, refundStatus: true, refundMethod: true, refundReference: true, processedAt: true } },
        } },
        assignments: { orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }], select: { id: true, tripState: true, assignmentStatus: true, assignedAt: true,
          vehicle: { select: { vehicleModel: true, plateNumber: true } }, driver: { select: { staff: { select: { user: { select: customerSelect } } } } },
          events: { orderBy: { occurredAt: 'asc' }, select: { id: true, action: true, reason: true, occurredAt: true } },
          travelSlip: { select: { actualTripStartAt: true, actualTripEndAt: true, completedAt: true, remarks: true } },
          turnaround: { select: { status: true, cleaningCompletedAt: true, inspectionCompletedAt: true, refuelingCompletedAt: true, issueDescription: true, issueResolvedAt: true, releasedAt: true } },
        } },
      } });
      if (!booking) throw new NotFoundException('Booking not found');
      const financial = bookingBalance(booking.finalQuotedPrice, booking.payments);
      const rows: Row[] = [{ id: booking.id, bookingId: booking.id, status: booking.bookingStatus, fields: {
        Booking: booking.id, Customer: name(booking.customer), Phone: booking.customer.phoneNumber ?? 'Not recorded',
        Status: booking.bookingStatus, Type: booking.bookingType, Channel: booking.salesChannel,
        Departure: date(booking.startDatetime), Return: date(booking.endDatetime), Passengers: String(booking.passengerCount),
        Route: booking.stops.map(stop => stop.locationName).join(' → '), Quote: money(booking.finalQuotedPrice), Received: money(financial.received),
        Balance: displayedBookingBalance(booking.bookingStatus, financial.balance), 'Payment deadline': date(booking.paymentDueAt), Notes: booking.notes ?? 'None',
      } }];
      for (const payment of booking.payments) {
        rows.push({ id: payment.id, fields: { Section: 'Payment', Reference: payment.providerReference ?? payment.id,
          Amount: money(payment.amount), Status: payment.paymentStatus, Channel: payment.provider ?? payment.paymentChannel, Method: payment.paymentMethod, Recorded: date(payment.createdAt), Paid: date(payment.paidAt),
          Evidence: payment.audits.map(audit => `${date(audit.occurredAt)}: ${audit.action}. ${audit.reason}`).join('\n') || 'No audit note recorded',
        } });
        for (const refund of payment.refunds) rows.push({ id: refund.id, fields: { Section: 'Refund', Amount: money(refund.refundAmount), Status: refund.refundStatus, Method: refund.refundMethod, Reference: refund.refundReference ?? 'Not recorded', Processed: date(refund.processedAt) } });
      }
      for (const assignment of booking.assignments) {
        rows.push({ id: assignment.id, fields: { Section: 'Driver dispatch', Driver: name(assignment.driver.staff.user), Vehicle: `${assignment.vehicle.vehicleModel} / ${assignment.vehicle.plateNumber}`, Status: assignment.assignmentStatus, 'Trip stage': assignment.tripState, Assigned: date(assignment.assignedAt) } });
        for (const event of assignment.events) rows.push({ id: event.id, fields: { Section: 'Driver report', Action: event.action, Report: event.reason ?? 'No note', Time: date(event.occurredAt) } });
        if (assignment.travelSlip) rows.push({ id: `${assignment.id}-completion`, fields: { Section: 'Trip completion report', Started: date(assignment.travelSlip.actualTripStartAt), Ended: date(assignment.travelSlip.actualTripEndAt), Completed: date(assignment.travelSlip.completedAt), Report: assignment.travelSlip.remarks ?? 'No note' } });
        const turnaround = assignment.turnaround;
        if (turnaround) rows.push({ id: `${assignment.id}-turnaround`, fields: { Section: 'Driver turnaround', Status: turnaround.status, Cleaning: date(turnaround.cleaningCompletedAt), Inspection: date(turnaround.inspectionCompletedAt), Refueling: date(turnaround.refuelingCompletedAt), Issue: turnaround.issueDescription ?? 'None', 'Issue resolved': date(turnaround.issueResolvedAt), Released: date(turnaround.releasedAt) } });
      }
      return { rows, page: 1, total: rows.length, metrics: [] };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  }

  async list(actorUserId: string, resource: string, query: RecordsQuery) {
    if (!['bookings', 'calendar', 'payments', 'balances', 'refunds', 'reports', 'finance-reports'].includes(resource)) throw new BadRequestException('Unknown record resource');
    return this.prisma.$transaction(async tx => {
      await readStaffOperator(tx, actorUserId);
      return this.read(tx, resource, query);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  }

  private async read(tx: Prisma.TransactionClient, resource: string, query: RecordsQuery) {
    const skip = (query.page - 1) * query.limit;
    const term = query.search?.trim();
    let period: { gte: Date; lt: Date } | undefined;
    if (query.month) {
      const [year, month] = query.month.split('-').map(Number);
      if (year < 2000 || year > 2100) throw new BadRequestException('Reporting year is out of range');
      period = { gte: new Date(Date.UTC(year, month - 1, 1) - 28800000), lt: new Date(Date.UTC(year, month, 1) - 28800000) };
    }
    if (['calendar', 'reports', 'finance-reports'].includes(resource) && !period) throw new BadRequestException('A reporting month is required');
    const bookingSearch: Prisma.BookingWhereInput = !term ? {} : /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(term) ? { id: term } : {
      AND: term.split(/\s+/).map(part => ({ OR: [
        { customer: { firstName: { contains: part, mode: 'insensitive' } } },
        { customer: { lastName: { contains: part, mode: 'insensitive' } } },
      ] })),
    };
    if (resource === 'payments') {
      const where: Prisma.PaymentWhereInput = { ...(term ? { booking: bookingSearch } : {}),
        ...(query.view === 'pending' ? { paymentStatus: PaymentStatus.PENDING } : query.view === 'history' ? { paymentStatus: { not: PaymentStatus.PENDING } } : {}) };
      const total = await tx.payment.count({ where });
      const payments = await tx.payment.findMany({ where, skip, take: query.limit, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, bookingId: true, amount: true, paymentStatus: true, paymentChannel: true, paymentMethod: true, provider: true, providerReference: true, createdAt: true, paidAt: true, booking: { select: { customer: { select: customerSelect } } } } });
      return { page: query.page, total, metrics: [], rows: payments.map(payment => ({ id: payment.id, bookingId: payment.bookingId, status: payment.paymentStatus, fields: { Customer: name(payment.booking.customer), Booking: payment.bookingId, Amount: money(payment.amount), Status: payment.paymentStatus, Channel: payment.provider ?? payment.paymentChannel, Method: payment.paymentMethod, Reference: payment.providerReference ?? 'Not recorded', Recorded: date(payment.createdAt), Paid: date(payment.paidAt) } })) };
    }
    if (resource === 'refunds') {
      const where: Prisma.RefundWhereInput = term ? { payment: { booking: bookingSearch } } : {};
      const total = await tx.refund.count({ where });
      const refunds = await tx.refund.findMany({ where, skip, take: query.limit, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }], select: { id: true, refundAmount: true, refundStatus: true, refundMethod: true, refundReference: true, refundReason: true, requestedAt: true, processedAt: true, payment: { select: { bookingId: true, provider: true, paymentChannel: true, paymentMethod: true, booking: { select: { customer: { select: customerSelect } } } } } } });
      return { page: query.page, total, metrics: [], rows: refunds.map(refund => ({ id: refund.id, bookingId: refund.payment.bookingId, status: refund.refundStatus, fields: { Customer: name(refund.payment.booking.customer), Amount: money(refund.refundAmount), Status: refund.refundStatus, 'Refund method': refund.refundMethod, 'Original channel': refund.payment.provider ?? refund.payment.paymentChannel, 'Original method': refund.payment.paymentMethod, Reference: refund.refundReference ?? 'Not recorded', Reason: refund.refundReason, Requested: date(refund.requestedAt), Processed: date(refund.processedAt) } })) };
    }
    if (resource === 'finance-reports') {
      // Collections are cash received, not recognition of accounting revenue.
      const groups = await tx.payment.groupBy({ by: ['paymentStatus', 'paymentChannel', 'paymentMethod'], where: { OR: [{ paidAt: period }, { paidAt: null, createdAt: period }] }, _count: { _all: true }, _sum: { amount: true } });
      const refunds = await tx.refund.aggregate({ where: { refundStatus: 'REFUNDED', processedAt: period }, _sum: { refundAmount: true } });
      const collections = sum(groups.filter(group => [...paidStates, PaymentStatus.REFUNDED].includes(group.paymentStatus)).map(group => group._sum.amount ?? new Prisma.Decimal(0)));
      const refunded = refunds._sum.refundAmount ?? new Prisma.Decimal(0);
      return { page: 1, total: groups.length, metrics: [{ label: 'Gross verified collections', value: money(collections) }, { label: 'Completed refunds', value: money(refunded) }, { label: 'Net cash movement', value: money(collections.minus(refunded)) }], rows: groups.map(group => ({ id: `${group.paymentStatus}-${group.paymentChannel}-${group.paymentMethod}`, fields: { Status: group.paymentStatus, Channel: group.paymentChannel, Method: group.paymentMethod, Transactions: String(group._count._all), Amount: money(group._sum.amount ?? new Prisma.Decimal(0)) } })) };
    }
    const where: Prisma.BookingWhereInput = { ...bookingSearch,
      ...(query.customerId ? { customerUserId: query.customerId } : {}),
      ...(resource === 'balances' || query.view === 'unpaid' ? { bookingStatus: BookingStatus.AWAITING_PAYMENT } : {}),
      ...(resource === 'calendar' ? { startDatetime: { lt: period!.lt }, endDatetime: { gt: period!.gte } } : resource === 'reports' ? { startDatetime: period } : {}) };
    if (resource === 'reports') {
      const groups = await tx.booking.groupBy({ by: ['bookingStatus'], where, _count: { _all: true }, _sum: { finalQuotedPrice: true } });
      const total = groups.reduce((count, group) => count + group._count._all, 0);
      const completed = groups.find(group => group.bookingStatus === BookingStatus.COMPLETED)?._count._all ?? 0;
      const cancelled = groups.find(group => group.bookingStatus === BookingStatus.CANCELLED)?._count._all ?? 0;
      return { page: 1, total, metrics: [{ label: 'Bookings departing this month', value: String(total) }, { label: 'Completed trips', value: String(completed) }, { label: 'Cancelled bookings', value: String(cancelled) }], rows: groups.map(group => ({ id: group.bookingStatus, status: group.bookingStatus, fields: { Status: group.bookingStatus, Bookings: String(group._count._all), 'Quoted value (not collections)': money(group._sum.finalQuotedPrice ?? new Prisma.Decimal(0)) } })) };
    }
    const total = await tx.booking.count({ where });
    const bookings = await tx.booking.findMany({ where, skip, take: query.limit, orderBy: [{ startDatetime: resource === 'calendar' ? 'asc' : 'desc' }, { id: 'asc' }], select: { id: true, bookingStatus: true, startDatetime: true, endDatetime: true, finalQuotedPrice: true, paymentDueAt: true, customer: { select: customerSelect },
      payments: { select: { amount: true, paymentStatus: true } }, stops: { orderBy: { sequenceNumber: 'asc' }, select: { locationName: true } } } });
    return { page: query.page, total, metrics: [], rows: bookings.map(booking => { const financial = bookingBalance(booking.finalQuotedPrice, booking.payments); return { id: booking.id, bookingId: booking.id, startsAt: booking.startDatetime.toISOString(), endsAt: booking.endDatetime.toISOString(), status: booking.bookingStatus, fields: { Customer: name(booking.customer), Route: booking.stops.map(stop => stop.locationName).join(' → '), Departure: date(booking.startDatetime), Return: date(booking.endDatetime), Status: booking.bookingStatus, Quote: money(booking.finalQuotedPrice), Received: money(financial.received), Balance: displayedBookingBalance(booking.bookingStatus, financial.balance), Deadline: date(booking.paymentDueAt), 'Deadline status': paymentDeadlineStatus(booking.bookingStatus, booking.paymentDueAt) } }; }) };
  }
}
