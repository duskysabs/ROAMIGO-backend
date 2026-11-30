import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { ActivatePaymentPolicyDto } from './payment-policy.dto.js';
import { PaymentPoliciesService } from './payment-policies.service.js';

@Controller('admin/payment-policies')
@Roles(UserRole.ADMIN)
export class PaymentPoliciesController {
  constructor(private readonly policies: PaymentPoliciesService) {}
  @Get()
  list(@Req() request: AuthenticatedRequest) { return this.policies.list(request.user!.id); }
  @Post('activate')
  activate(@Req() request: AuthenticatedRequest, @Body() dto: ActivatePaymentPolicyDto) { return this.policies.activate(request.user!.id, dto); }
}
