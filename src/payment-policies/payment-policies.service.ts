import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { requireMasterDataAdmin, auditMasterData } from '../common/master-data-audit.js';
import { ActivatePaymentPolicyDto } from './payment-policy.dto.js';

@Injectable()
export class PaymentPoliciesService {
  constructor(private readonly prisma: PrismaService) {}

  list(actorUserId: string) {
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, actorUserId);
      return tx.paymentPolicy.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100 });
    });
  }

  activate(actorUserId: string, dto: ActivatePaymentPolicyDto) {
    if (dto.confirmed !== true) throw new BadRequestException('Confirm payment policy activation');
    if ((dto.lateBookingMode !== 'GRACE' && dto.graceMinutes !== 0) || (dto.lateBookingMode === 'GRACE' && dto.graceMinutes < 1)) throw new BadRequestException('Use zero grace for rejection or review, or a positive grace period');
    if (dto.cutoffMinute === null && dto.daysBefore < 1) throw new BadRequestException('Departure-relative deadlines require at least one calendar day');
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, actorUserId);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(190016)::text`;
      const current = await tx.paymentPolicy.findFirst({ where: { isActive: true } });
      if ((current?.id ?? null) !== dto.expectedActiveId) throw new ConflictException('The active payment policy changed. Refresh and review it again.');
      if (current) {
        const retired = await tx.paymentPolicy.update({ where: { id: current.id }, data: { isActive: false } });
        await auditMasterData(tx, actorUserId, 'PAYMENT_POLICY', current.id, 'DEACTIVATE', current, retired);
      }
      const policy = await tx.paymentPolicy.create({ data: { daysBefore: dto.daysBefore, cutoffMinute: dto.cutoffMinute, lateBookingMode: dto.lateBookingMode, graceMinutes: dto.graceMinutes, createdByAdminId: actorUserId, isActive: true } });
      await auditMasterData(tx, actorUserId, 'PAYMENT_POLICY', policy.id, 'ACTIVATE', null, policy);
      return policy;
    }, { timeout: 15_000 });
  }
}
