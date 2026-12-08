import { Body, ConflictException, Controller, Get, Patch, Req } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { auditMasterData, requireMasterDataAdmin } from '../common/master-data-audit.js';
import { ADVANCE_POLICY_ID, advancePolicyContract, readAdvancePolicy } from './advance-policy.js';

export class UpdateAdvancePolicyDto {
  @IsInt() @Min(1) @Max(3650)
  minimumAdvanceDays!: number;

  @IsInt() @Min(1) @Max(2147483646)
  expectedVersion!: number;
}

@Controller('admin/booking-advance-policy')
@Roles(UserRole.ADMIN)
export class AdvancePolicyController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  read(@Req() request: AuthenticatedRequest) {
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, request.user!.id);
      return advancePolicyContract(await readAdvancePolicy(tx));
    });
  }

  @Patch()
  update(@Req() request: AuthenticatedRequest, @Body() dto: UpdateAdvancePolicyDto) {
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, request.user!.id);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(190017)::text`;
      const before = await readAdvancePolicy(tx);
      if (before.version !== dto.expectedVersion) {
        throw new ConflictException('Booking notice settings changed. Reload and review the current value before saving.');
      }
      await tx.$executeRaw`
        UPDATE public.booking_advance_policy
        SET minimum_advance_days = ${dto.minimumAdvanceDays}, version = version + 1,
            updated_at = clock_timestamp()
        WHERE booking_advance_policy_id = ${ADVANCE_POLICY_ID}::uuid`;
      const after = await readAdvancePolicy(tx);
      await auditMasterData(tx, request.user!.id, 'BOOKING_ADVANCE_POLICY', after.id, 'UPDATE', before, after);
      return advancePolicyContract(after);
    }, { timeout: 15_000 });
  }
}
