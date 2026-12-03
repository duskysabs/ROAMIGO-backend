import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { AccountStatus, AssignmentStatus, BookingSalesChannel, BookingStatus, PaymentChannel, PaymentMethod, PaymentStatus, UserRole } from '../generated/prisma/enums.js';
import { assertBookingTransition } from '../bookings/booking-transition.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssignmentsService } from '../assignments/assignments.service.js';
import { createTestCheckout, expireVerifiedTestCheckout, getVerifiedTestPayment, PaymongoRejectedRequest, testSecretKey } from './paymongo-client.js';
import { validTestSignature } from './paymongo-signature.js';
import { requireStaffOperator } from '../common/staff-operator.js';

type Event = { data?: { id?: unknown; attributes?: { type?: unknown; livemode?: unknown; data?: { id?: unknown } } } };

@Injectable()
export class PaymongoService {
  constructor(private readonly prisma: PrismaService, private readonly assignments: AssignmentsService) {}

  async createCheckout(customerUserId: string, bookingId: string) {
    testSecretKey();
    if (!process.env.PAYMONGO_TEST_WEBHOOK_SECRET?.trim()) throw new ServiceUnavailableException('PayMongo test webhook is not configured');
    const successUrl = this.returnUrl('PAYMONGO_TEST_SUCCESS_URL', bookingId);
    const cancelUrl = this.returnUrl('PAYMONGO_TEST_CANCEL_URL', bookingId);
    const reserved = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT user_id FROM public.user_profile WHERE user_id = ${customerUserId}::uuid FOR NO KEY UPDATE`;
      await tx.$queryRaw`SELECT staff_id FROM public.staff WHERE user_id = ${customerUserId}::uuid FOR UPDATE`;
      const actor = await tx.userProfile.findUnique({ where: { userId: customerUserId }, include: { staff: { include: { driver: true } } } });
      if (!actor || actor.role !== UserRole.CUSTOMER || actor.accountStatus !== AccountStatus.ACTIVE || actor.staff?.driver) throw new ForbiddenException('An active Customer account is required');
      await this.lockBooking(tx, bookingId);
      const booking = await tx.booking.findFirst({ where: { id: bookingId, customerUserId }, select: {
        id: true, bookingStatus: true, salesChannel: true, finalQuotedPrice: true, paymentDueAt: true,
      } });
      if (!booking) throw new NotFoundException('Booking not found');
      if (booking.salesChannel !== BookingSalesChannel.ONLINE) throw new ConflictException('PayMongo checkout requires an online booking');
      if (booking.bookingStatus !== BookingStatus.AWAITING_PAYMENT) throw new ConflictException('Booking is not awaiting payment');
      if (booking.paymentDueAt && booking.paymentDueAt <= new Date()) throw new ConflictException('The stored payment deadline has passed. Contact payment support; an existing provider session still requires separate resolution.');
      const existing = await tx.paymongoCheckout.findUnique({ where: { bookingId } });
      if (existing?.sessionId && existing.checkoutUrl) {
        const expired = await tx.payment.findFirst({ where: { bookingId, provider: 'paymongo:test', providerReference: existing.sessionId, paymentStatus: PaymentStatus.EXPIRED }, select: { id: true } });
        if (expired) throw new ConflictException('This checkout was closed; contact support rather than reopening its URL');
        return { existing: { sessionId: existing.sessionId, checkoutUrl: existing.checkoutUrl }, booking: null };
      }
      if (existing) throw new ConflictException('PayMongo checkout is being prepared; contact support if this persists');
      const priorPayment = await tx.payment.findFirst({ where: {
        bookingId, OR: [{ paymentStatus: { in: [PaymentStatus.PENDING, PaymentStatus.PAID, PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] } }, { paidAt: { not: null } }],
      }, select: { id: true } });
      if (priorPayment) throw new ConflictException('Booking already has an active payment');
      if (!booking.finalQuotedPrice.greaterThan(0) || !Number.isSafeInteger(booking.finalQuotedPrice.times(100).toNumber())) throw new BadRequestException('Booking quote cannot be charged');
      await tx.paymongoCheckout.create({ data: { bookingId } });
      return { existing: null, booking };
    }, { timeout: 15_000 });
    if (reserved.existing) return reserved.existing;
    const amountCentavos = reserved.booking!.finalQuotedPrice.times(100).toNumber();
    if (!Number.isSafeInteger(amountCentavos)) throw new BadRequestException('Booking quote cannot be charged');
    let session: { sessionId: string; checkoutUrl: string };
    try {
      session = await createTestCheckout({ bookingId, amountCentavos, successUrl, cancelUrl });
    } catch (error) {
      // A definitive client error did not create a session; network errors and
      // ambiguous provider responses keep the reservation for manual recovery.
      if (error instanceof PaymongoRejectedRequest) {
        await this.prisma.paymongoCheckout.deleteMany({ where: { bookingId, sessionId: null } });
      }
      throw error;
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockBooking(tx, bookingId);
      const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
      if (booking.salesChannel !== BookingSalesChannel.ONLINE || booking.bookingStatus !== BookingStatus.AWAITING_PAYMENT || !booking.finalQuotedPrice.equals(reserved.booking!.finalQuotedPrice)) {
        throw new ConflictException('Booking changed while checkout was being prepared; contact support');
      }
      await tx.payment.create({ data: {
        bookingId, paymentChannel: PaymentChannel.ONLINE, paymentMethod: PaymentMethod.OTHER,
        provider: 'paymongo:test', providerReference: session.sessionId,
        amount: booking.finalQuotedPrice, currency: 'PHP', paymentStatus: PaymentStatus.PENDING,
        audits: { create: { actorUserId: customerUserId, actorRole: UserRole.CUSTOMER,
          action: 'RECORDED', nextState: PaymentStatus.PENDING, reason: 'PayMongo test checkout created' } },
      } });
      await tx.paymongoCheckout.update({ where: { bookingId }, data: session });
    }, { timeout: 15_000 });
    return session;
  }

  async acceptWebhook(header: string | undefined, rawBody: Buffer | undefined) {
    const secret = process.env.PAYMONGO_TEST_WEBHOOK_SECRET;
    if (!secret) throw new ServiceUnavailableException('PayMongo test webhook is not configured');
    if (!rawBody || rawBody.length > 256 * 1024 || !validTestSignature(header, rawBody, secret)) {
      throw new UnauthorizedException('Invalid PayMongo webhook signature');
    }
    let event: Event;
    try { event = JSON.parse(rawBody.toString('utf8')) as Event; }
    catch { throw new BadRequestException('Invalid PayMongo webhook JSON'); }
    const attributes = event?.data?.attributes;
    if (attributes?.livemode !== false) throw new UnauthorizedException('Live PayMongo events are disabled');
    if (attributes.type !== 'checkout_session.payment.paid') return { received: true, ignored: true };
    const eventId = event.data?.id;
    const sessionId = attributes.data?.id;
    if (typeof eventId !== 'string' || !/^evt_[A-Za-z0-9]+$/.test(eventId) || typeof sessionId !== 'string' || !/^cs_[A-Za-z0-9]+$/.test(sessionId)) {
      throw new BadRequestException('Invalid PayMongo checkout event');
    }
    if (await this.prisma.paymongoWebhookEvent.findUnique({ where: { eventId }, select: { eventId: true } })) {
      return { received: true, duplicate: true };
    }
    await this.settleVerifiedPayment(sessionId, eventId);
    return { received: true };
  }

  async reconcile(actorUserId: string, bookingId: string, reason: string) {
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 500) {
      throw new BadRequestException('A reconciliation reason of 3 to 500 characters is required');
    }
    const checkout = await this.prisma.$transaction(async (tx) => {
      await requireStaffOperator(tx, actorUserId);
      const stored = await tx.paymongoCheckout.findUnique({ where: { bookingId } });
      if (!stored?.sessionId) throw new ConflictException('No recorded checkout session is available; manual provider investigation is required');
      return stored;
    });
    await this.settleVerifiedPayment(checkout.sessionId!, undefined, { actorUserId, reason: reason.trim() });
    return { reconciled: true };
  }

  async reconcileDeadlineSession(sessionId: string) {
    await this.settleVerifiedPayment(sessionId);
  }

  async expireCheckout(actorUserId: string, bookingId: string, reason: string) {
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 500) throw new BadRequestException('An expiry reason of 3 to 500 characters is required');
    const prepare = async (tx: Prisma.TransactionClient) => {
      const actor = await requireStaffOperator(tx, actorUserId);
      await this.lockBooking(tx, bookingId);
      const checkout = await tx.paymongoCheckout.findUnique({ where: { bookingId } });
      if (!checkout?.sessionId) throw new ConflictException('No recorded checkout session is available; manual provider investigation is required');
      const payment = await tx.payment.findUnique({ where: { provider_providerReference: { provider: 'paymongo:test', providerReference: checkout.sessionId } }, include: { booking: true } });
      if (!payment || payment.bookingId !== bookingId || payment.paymentChannel !== PaymentChannel.ONLINE || payment.booking.salesChannel !== BookingSalesChannel.ONLINE || payment.paidAt || (payment.paymentStatus !== PaymentStatus.PENDING && payment.paymentStatus !== PaymentStatus.EXPIRED)) {
        throw new ConflictException('Payment is not eligible for unpaid checkout expiry');
      }
      if (payment.booking.bookingStatus !== BookingStatus.AWAITING_PAYMENT) throw new ConflictException('Booking is no longer awaiting payment');
      if (await tx.assignmentRequest.findUnique({ where: { bookingId } }) || await tx.bookingAssignment.findFirst({ where: { bookingId, assignmentStatus: AssignmentStatus.ASSIGNED }, select: { id: true } }) || await tx.payment.findFirst({ where: { bookingId, OR: [{ paymentStatus: { in: [PaymentStatus.PAID, PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED] } }, { paidAt: { not: null } }] }, select: { id: true } })) {
        throw new ConflictException('Payment or allocation requires separate review');
      }
      return { actor, checkout, payment };
    };
    const initial = await this.prisma.$transaction(prepare, { timeout: 15_000 });
    await expireVerifiedTestCheckout(initial.checkout.sessionId!);
    await this.prisma.$transaction(async tx => {
      const { actor, checkout, payment } = await prepare(tx);
      if (checkout.sessionId !== initial.checkout.sessionId) throw new ConflictException('Checkout changed during provider verification');
      if (payment.paymentStatus === PaymentStatus.EXPIRED) {
        const receipt = await tx.paymentAudit.findUnique({ where: { paymentId_action: { paymentId: payment.id, action: 'CHECKOUT_EXPIRED' } } });
        if (!receipt) throw new ConflictException('Checkout expiry evidence needs review');
        return;
      }
      await tx.payment.update({ where: { id: payment.id }, data: { paymentStatus: PaymentStatus.EXPIRED, audits: { create: {
        actorSource: 'USER', actorUserId, actorRole: actor.role, action: 'CHECKOUT_EXPIRED', previousState: PaymentStatus.PENDING, nextState: PaymentStatus.EXPIRED, reason: reason.trim(),
      } } } });
    }, { timeout: 15_000 });
    return { expired: true, bookingCancelled: false };
  }

  private async settleVerifiedPayment(sessionId: string, eventId?: string, operator?: { actorUserId: string; reason: string }) {
    const confirmed = await getVerifiedTestPayment(sessionId);
    const bookingId = await this.prisma.$transaction(async (tx) => {
      const actor = operator ? await requireStaffOperator(tx, operator.actorUserId) : null;
      const checkout = await tx.paymongoCheckout.findUnique({ where: { sessionId } });
      if (!checkout) throw new ServiceUnavailableException('PayMongo checkout is not yet recorded');
      await this.lockBooking(tx, checkout.bookingId);
      if (eventId && await tx.paymongoWebhookEvent.findUnique({ where: { eventId }, select: { eventId: true } })) return null;
      const payment = await tx.payment.findUnique({ where: { provider_providerReference: {
        provider: 'paymongo:test', providerReference: sessionId,
      } }, include: { booking: true } });
      if (!payment || payment.bookingId !== checkout.bookingId) throw new ServiceUnavailableException('PayMongo payment is not yet recorded');
      if (payment.paymentChannel !== PaymentChannel.ONLINE || payment.booking.salesChannel !== BookingSalesChannel.ONLINE) throw new ConflictException('PayMongo payment channel does not match the online booking');
      if (confirmed.currency !== 'PHP' || confirmed.amountCentavos !== payment.amount.times(100).toNumber() || !payment.amount.equals(payment.booking.finalQuotedPrice)) {
        throw new ConflictException('PayMongo paid amount does not match the booking quote');
      }
      if (payment.paymentStatus !== PaymentStatus.PENDING && payment.paymentStatus !== PaymentStatus.PAID) throw new ConflictException('PayMongo payment needs manual review');
      if (confirmed.method) {
        if (payment.paymentMethod !== PaymentMethod.OTHER && payment.paymentMethod !== confirmed.method.category) {
          throw new ConflictException('PayMongo payment method conflicts with recorded evidence');
        }
        const reason = `PayMongo test payment source independently verified: ${confirmed.method.source}`;
        const prior = await tx.paymentAudit.findUnique({ where: { paymentId_action: { paymentId: payment.id, action: 'METHOD_VERIFIED' } } });
        if (prior && prior.reason !== reason) throw new ConflictException('PayMongo payment source conflicts with recorded evidence');
        if (!prior) await tx.paymentAudit.create({ data: {
          paymentId: payment.id, actorSource: 'SYSTEM', action: 'METHOD_VERIFIED',
          previousState: payment.paymentStatus, nextState: payment.paymentStatus, reason,
        } });
        if (payment.paymentMethod !== confirmed.method.category) {
          await tx.payment.update({ where: { id: payment.id }, data: { paymentMethod: confirmed.method.category } });
        }
      }
      if (eventId) await tx.paymongoWebhookEvent.create({ data: { eventId, sessionId } });
      if (operator && actor) {
        const prior = await tx.paymentAudit.findUnique({ where: { paymentId_action: { paymentId: payment.id, action: 'RECONCILED' } } });
        if (!prior) await tx.paymentAudit.create({ data: {
          paymentId: payment.id, actorSource: 'USER', actorUserId: operator.actorUserId, actorRole: actor.role,
          action: 'RECONCILED', previousState: payment.paymentStatus, nextState: PaymentStatus.PAID, reason: operator.reason,
        } });
      }
      if (payment.paymentStatus === PaymentStatus.PAID) return null;
      const assign = payment.booking.bookingStatus === BookingStatus.AWAITING_PAYMENT && (!payment.booking.paymentDueAt || payment.booking.paymentDueAt > new Date());
      await tx.payment.update({ where: { id: payment.id }, data: {
        paymentStatus: PaymentStatus.PAID, paidAt: new Date(),
        audits: { create: { actorSource: 'SYSTEM',
          action: 'DECIDED', previousState: PaymentStatus.PENDING, nextState: PaymentStatus.PAID,
          reason: assign ? 'PayMongo test payment independently verified' : 'PayMongo test payment verified after booking state changed or deadline passed; staff review needed' } },
      } });
      if (!assign) return null;
      assertBookingTransition(payment.booking.bookingStatus, BookingStatus.PAID_AWAITING_ASSIGNMENT);
      await tx.booking.update({ where: { id: checkout.bookingId }, data: { bookingStatus: BookingStatus.PAID_AWAITING_ASSIGNMENT } });
      await tx.bookingTransition.create({ data: {
        bookingId: checkout.bookingId, actorSource: 'SYSTEM', previousState: BookingStatus.AWAITING_PAYMENT,
        nextState: BookingStatus.PAID_AWAITING_ASSIGNMENT, reason: 'Full PayMongo test payment verified; assignment pending',
      } });
      await tx.assignmentRequest.create({ data: { bookingId: checkout.bookingId, actorUserId: payment.booking.customerUserId } });
      return checkout.bookingId;
    }, { timeout: 15_000 });
    if (bookingId) await this.assignments.process(bookingId);
  }

  private configuredUrl(name: string): string {
    const value = process.env[name];
    try {
      const url = new URL(value ?? '');
      if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return url.toString();
    } catch { /* missing or malformed configuration */ }
    throw new ServiceUnavailableException(`${name} is not configured with a valid URL`);
  }

  private returnUrl(name: string, bookingId: string) {
    const url = new URL(this.configuredUrl(name));
    url.searchParams.set('bookingId', bookingId);
    return url.toString();
  }

  private async lockBooking(tx: Prisma.TransactionClient, bookingId: string) {
    await tx.$queryRaw`SELECT booking_id FROM public.booking WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;
  }
}
