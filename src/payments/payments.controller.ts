import { AuditBookingCommand } from '../booking-audit/booking-command-audit.decorator.js';
import { CursorPageQueryDto } from '../common/dto/cursor-page-query.dto.js';
import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { RecordManualPaymentDto, ReviewManualPaymentDto } from './dto/manual-payment.dto.js';
import { PaymentsService } from './payments.service.js';
import { PaymongoService } from './paymongo.service.js';

@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService, private readonly paymongo: PaymongoService) {}

  @AuditBookingCommand({ command: 'ONLINE_EXPIRE', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post('staff/bookings/:bookingId/payments/paymongo/expire')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  expireCheckout(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() dto: ReviewManualPaymentDto) {
    return this.paymongo.expireCheckout(request.user!.id, bookingId, dto.reason);
  }

  @Get('staff/payment-deadlines/overdue')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  overdue(@Req() request: AuthenticatedRequest, @Query() query: CursorPageQueryDto) {
    return this.payments.overdue(request.user!.id, query);
  }

  @AuditBookingCommand({ command: 'ONLINE_RECONCILE', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post('staff/bookings/:bookingId/payments/paymongo/reconcile')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  reconcile(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() dto: ReviewManualPaymentDto) {
    return this.paymongo.reconcile(request.user!.id, bookingId, dto.reason);
  }

  @AuditBookingCommand({ command: 'ONLINE_CHECKOUT', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post('bookings/:bookingId/payments/paymongo/checkout')
  @Roles(UserRole.CUSTOMER)
  checkout(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() body?: Record<string, unknown>) {
    if (body && Object.keys(body).length) throw new BadRequestException('Checkout does not accept client payment details');
    return this.paymongo.createCheckout(request.user!.id, bookingId);
  }

  @Post('webhooks/paymongo/test')
  @HttpCode(200)
  webhook(@Req() request: Request & { rawBody?: Buffer }) {
    const signature = request.headers['paymongo-signature'];
    return this.paymongo.acceptWebhook(typeof signature === 'string' ? signature : undefined, request.rawBody);
  }

  @AuditBookingCommand({ command: 'RECEIPT_RECORD', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post('staff/bookings/:bookingId/payments/manual')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  record(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() dto: RecordManualPaymentDto) {
    return this.payments.record(request.user!.id, bookingId, dto);
  }

  @Get('bookings/:bookingId/payments')
  @Roles(UserRole.CUSTOMER)
  mine(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Query() query: CursorPageQueryDto) {
    return this.payments.listMine(request.user!.id, bookingId, query);
  }

  @Get('staff/payment-reviews')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  pending(@Req() request: AuthenticatedRequest, @Query() query: CursorPageQueryDto) {
    return this.payments.pending(request.user!.id, query);
  }

  @AuditBookingCommand({ command: 'RECEIPT_APPROVE', subject: 'PAYMENT', reference: { source: 'params', key: 'paymentId' } })
  @Post('staff/payment-reviews/:paymentId/approve')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  approve(@Req() request: AuthenticatedRequest, @Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() dto: ReviewManualPaymentDto) {
    return this.payments.review(request.user!.id, paymentId, true, dto);
  }

  @AuditBookingCommand({ command: 'RECEIPT_REJECT', subject: 'PAYMENT', reference: { source: 'params', key: 'paymentId' } })
  @Post('staff/payment-reviews/:paymentId/reject')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  reject(@Req() request: AuthenticatedRequest, @Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() dto: ReviewManualPaymentDto) {
    return this.payments.review(request.user!.id, paymentId, false, dto);
  }
}
