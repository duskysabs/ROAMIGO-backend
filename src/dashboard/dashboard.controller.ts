import { Controller, Get, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardSummaryQueryDto } from './dto/dashboard-summary-query.dto.js';

@Controller('staff/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  summary(
    @Req() request: AuthenticatedRequest,
    @Query() query: DashboardSummaryQueryDto,
  ) {
    return this.dashboard.summary(request.user!.id, query.limit);
  }
  @Get('booking')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  booking(@Req() request: AuthenticatedRequest) { return this.dashboard.booking(request.user!.id); }

  @Get('accounting')
  @Roles(UserRole.ADMIN, UserRole.STAFF)
  accounting(@Req() request: AuthenticatedRequest) { return this.dashboard.accounting(request.user!.id); }
}
