import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { RecordsQuery } from './dto/records-query.dto.js';
import { RecordsService } from './records.service.js';

@Controller('staff/records')
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class RecordsController {
  constructor(private readonly records: RecordsService) {}

  @Get('bookings/:id')
  booking(@Req() request: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.records.booking(request.user!.id, id);
  }

  @Get(':resource')
  list(@Req() request: AuthenticatedRequest, @Param('resource') resource: string, @Query() query: RecordsQuery) {
    return this.records.list(request.user!.id, resource, query);
  }
}
