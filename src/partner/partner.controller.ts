import { Injectable, CanActivate, ExecutionContext, Controller, Get, Post, Body, Param, ParseUUIDPipe, Query, UseGuards, Req, Header } from '@nestjs/common';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PartnerService, CreatePartnerKeyDto } from './partner.service.js';
@Injectable()
export class PartnerKeyGuard implements CanActivate {
  constructor(private readonly partner: PartnerService) {}
  async canActivate(context: ExecutionContext) {
    await this.partner.authenticate(context.switchToHttp().getRequest<Request>().headers['x-api-key']);
    return true;
  }
}
@Controller('partner/v1')
@UseGuards(PartnerKeyGuard)
export class PartnerController {
  constructor(private readonly partner: PartnerService) {}
  @Get('tour-packages') @Header('Cache-Control', 'no-store') packages(@Query('page') page?: string) { return this.partner.packages(page); }
  @Get('tour-packages/:id') @Header('Cache-Control', 'no-store') package(@Param('id', ParseUUIDPipe) id: string) { return this.partner.package(id); }
  @Get('vehicle-types') @Header('Cache-Control', 'no-store') vehicles() { return this.partner.vehicles(); }
  @Get('booking-policy') @Header('Cache-Control', 'no-store') policy() { return this.partner.policy(); }
}
@Controller('admin/integrations')
@Roles(UserRole.ADMIN)
export class PartnerAdminController {
  constructor(private readonly partner: PartnerService) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() req: AuthenticatedRequest) { return this.partner.list(req.user!.id); }
  @Post() @Header('Cache-Control', 'no-store') create(@Req() req: AuthenticatedRequest, @Body() dto: CreatePartnerKeyDto) { return this.partner.create(req.user!.id, dto); }
  @Post(':id/revoke') @Header('Cache-Control', 'no-store') revoke(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.partner.revoke(req.user!.id, id); }
}
