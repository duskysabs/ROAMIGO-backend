import { AuditBookingCommand } from '../booking-audit/booking-command-audit.decorator.js';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { BookingReviewsService } from './booking-reviews.service.js';
import { RecordOutsourcedDetailsDto } from './dto/record-outsourced-details.dto.js';
import { RejectBookingReviewDto } from './dto/reject-booking-review.dto.js';

@Controller('staff/booking-reviews')
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class BookingReviewsController {
  constructor(private readonly bookingReviews: BookingReviewsService) {}

  @Get()
  listPending(@Req() request: AuthenticatedRequest) {
    return this.bookingReviews.listPending(request.user!.id);
  }

  @Get(':bookingId')
  findPending(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string) {
    return this.bookingReviews.findPending(request.user!.id, bookingId);
  }

  @AuditBookingCommand({ command: 'OUTSOURCED_DETAILS', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Put(':bookingId/outsourced-details')
  recordOutsourcedDetails(
    @Req() request: AuthenticatedRequest,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RecordOutsourcedDetailsDto,
  ) {
    return this.bookingReviews.recordOutsourcedDetails(
      request.user!.id,
      bookingId,
      dto,
    );
  }

  @AuditBookingCommand({ command: 'REVIEW_REJECT', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post(':bookingId/reject')
  reject(
    @Req() request: AuthenticatedRequest,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: RejectBookingReviewDto,
  ) {
    return this.bookingReviews.rejectByStaff(
      request.user!.id,
      bookingId,
      dto.reason,
    );
  }
}
