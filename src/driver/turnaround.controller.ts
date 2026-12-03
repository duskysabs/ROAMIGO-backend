import { Body, Controller, Get, Param, ParseEnumPipe, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { CursorPageQueryDto } from '../common/dto/cursor-page-query.dto.js';
import { UserRole } from '../generated/prisma/enums.js';
import { ReportTurnaroundIssueDto, TurnaroundItem, TurnaroundReasonDto } from './dto/turnaround.dto.js';
import { TurnaroundService } from './turnaround.service.js';

@Controller('driver/turnarounds')
@Roles(UserRole.DRIVER)
export class DriverTurnaroundController {
  constructor(private readonly turnarounds: TurnaroundService) {}

  @Get('current')
  current(@Req() request: AuthenticatedRequest) {
    return this.turnarounds.current(request.user!.id);
  }

  @Post(':turnaroundId/items/:item/complete')
  completeItem(
    @Req() request: AuthenticatedRequest,
    @Param('turnaroundId', ParseUUIDPipe) turnaroundId: string,
    @Param('item', new ParseEnumPipe(TurnaroundItem)) item: TurnaroundItem,
  ) {
    return this.turnarounds.completeItem(request.user!.id, turnaroundId, item);
  }

  @Post(':turnaroundId/report-issue')
  reportIssue(
    @Req() request: AuthenticatedRequest,
    @Param('turnaroundId', ParseUUIDPipe) turnaroundId: string,
    @Body() dto: ReportTurnaroundIssueDto,
  ) {
    return this.turnarounds.reportIssue(request.user!.id, turnaroundId, dto.description);
  }

  @Post(':turnaroundId/release')
  release(
    @Req() request: AuthenticatedRequest,
    @Param('turnaroundId', ParseUUIDPipe) turnaroundId: string,
    @Body() dto: TurnaroundReasonDto,
  ) {
    return this.turnarounds.release(request.user!.id, turnaroundId, dto.reason, true);
  }

  @Post(':turnaroundId/resolve-issue')
  resolveIssue(
    @Req() request: AuthenticatedRequest,
    @Param('turnaroundId', ParseUUIDPipe) turnaroundId: string,
    @Body() dto: TurnaroundReasonDto,
  ) {
    return this.turnarounds.resolveIssue(request.user!.id, turnaroundId, dto.reason, true);
  }
}

@Controller('staff/turnarounds')
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class StaffTurnaroundController {
  constructor(private readonly turnarounds: TurnaroundService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: CursorPageQueryDto) {
    return this.turnarounds.list(request.user!.id, query);
  }

  @Post(':turnaroundId/resolve-issue')
  resolveIssue(
    @Req() request: AuthenticatedRequest,
    @Param('turnaroundId', ParseUUIDPipe) turnaroundId: string,
    @Body() dto: TurnaroundReasonDto,
  ) {
    return this.turnarounds.resolveIssue(request.user!.id, turnaroundId, dto.reason);
  }

  @Post(':turnaroundId/release')
  release(
    @Req() request: AuthenticatedRequest,
    @Param('turnaroundId', ParseUUIDPipe) turnaroundId: string,
    @Body() dto: TurnaroundReasonDto,
  ) {
    return this.turnarounds.release(request.user!.id, turnaroundId, dto.reason);
  }
}
