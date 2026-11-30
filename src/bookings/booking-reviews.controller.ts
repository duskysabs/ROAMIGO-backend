import { AuditBookingCommand } from '../booking-audit/booking-command-audit.decorator.js';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { BookingReviewsService } from './booking-reviews.service.js';
import { RecordOutsourcedDetailsDto } from './dto/record-outsourced-details.dto.js';
import { RejectBookingReviewDto } from './dto/reject-booking-review.dto.js';
import { ReviewClaimDto, ReleaseReviewClaimDto } from './dto/review-claim.dto.js';

@Controller('staff/booking-reviews')
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class BookingReviewsController {
  constructor(private readonly bookingReviews: BookingReviewsService) {}

  @AuditBookingCommand({ command: 'REVIEW_CLAIM', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post(':bookingId/claim')
  claim(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() dto: ReviewClaimDto) {
    return this.bookingReviews.manageClaim(request.user!.id, bookingId, 'claim', dto.expectedVersion);
  }

  @AuditBookingCommand({ command: 'REVIEW_RELEASE', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post(':bookingId/release')
  release(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() dto: ReleaseReviewClaimDto) {
    return this.bookingReviews.manageClaim(request.user!.id, bookingId, 'release', dto.expectedVersion, dto.reason);
  }

  @Roles(UserRole.ADMIN)
  @AuditBookingCommand({ command: 'REVIEW_TAKEOVER', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } })
  @Post(':bookingId/takeover')
  takeover(@Req() request: AuthenticatedRequest, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body() dto: ReleaseReviewClaimDto) {
    return this.bookingReviews.manageClaim(request.user!.id, bookingId, 'takeover', dto.expectedVersion, dto.reason);
  }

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
