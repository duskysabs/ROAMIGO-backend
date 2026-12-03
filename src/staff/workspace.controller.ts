import { BadRequestException, Controller, Get, Param, Query, Req } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { readStaffOperator } from '../common/staff-operator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { UserRole } from '../generated/prisma/enums.js';

class WorkspaceQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}

@Controller('staff/workspace')
@Roles(UserRole.ADMIN, UserRole.STAFF)
export class WorkspaceController {
  constructor(private readonly prisma: PrismaService) {}

  @Get(':resource')
  async read(@Req() request: AuthenticatedRequest, @Param('resource') resource: string, @Query() query: WorkspaceQuery) {
    if (!['calendar', 'customers', 'reports'].includes(resource)) throw new BadRequestException('Unknown staff resource');
    return this.prisma.$transaction(async tx => {
      await readStaffOperator(tx, request.user!.id);
      const skip = (query.page - 1) * query.limit;
      const term = query.search?.trim();
      if (resource === 'customers') {
        const where: Prisma.UserProfileWhereInput = { role: UserRole.CUSTOMER,
          ...(term ? { OR: [{ firstName: { contains: term, mode: 'insensitive' } }, { lastName: { contains: term, mode: 'insensitive' } }, { phoneNumber: { contains: term } }] } : {}) };
        const [items, total] = await Promise.all([
          tx.userProfile.findMany({ where, skip, take: query.limit, orderBy: [{ lastName: 'asc' }, { userId: 'asc' }], select: {
            userId: true, firstName: true, lastName: true, phoneNumber: true, homeAddress: true, accountStatus: true, _count: { select: { bookings: true } },
          } }), tx.userProfile.count({ where }),
        ]);
        return { items: items.map(row => ({ id: row.userId, name: `${row.firstName} ${row.lastName}`, phone: row.phoneNumber, address: row.homeAddress, status: row.accountStatus, bookings: row._count.bookings })), total, page: query.page, limit: query.limit };
      }
      if (!query.month) throw new BadRequestException('A reporting month is required');
      const [year, month] = query.month.split('-').map(Number);
      const start = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600000);
      const end = new Date(Date.UTC(year, month, 1) - 8 * 3600000);
      const where: Prisma.BookingWhereInput = { startDatetime: { lt: end }, endDatetime: { gt: start } };
      if (resource === 'reports') {
        // Reports count each booking in its Manila departure month.
        where.startDatetime = { gte: start, lt: end };
        const groups = await tx.booking.groupBy({ by: ['bookingStatus'], where, _count: { _all: true } });
        const items = groups.map(row => ({ status: row.bookingStatus, bookings: row._count._all }));
        return { items, total: items.reduce((sum, row) => sum + row.bookings, 0), month: query.month };
      }
      const [items, total] = await Promise.all([
        tx.booking.findMany({ where, skip, take: query.limit, orderBy: [{ startDatetime: 'asc' }, { id: 'asc' }], select: {
          id: true, startDatetime: true, endDatetime: true, bookingStatus: true, passengerCount: true,
          customer: { select: { firstName: true, lastName: true } }, vehicleType: { select: { vehicleType: true } },
          stops: { orderBy: { sequenceNumber: 'asc' }, select: { locationName: true } },
        } }), tx.booking.count({ where }),
      ]);
      return { items: items.map(({ customer, vehicleType, stops, ...row }) => ({ ...row, customer: `${customer.firstName} ${customer.lastName}`, vehicleType: vehicleType.vehicleType, route: stops.map(stop => stop.locationName).join(' → ') })), total, page: query.page, limit: query.limit };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  }
}
