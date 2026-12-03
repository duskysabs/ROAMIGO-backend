import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  AccountStatus,
  DriverStatus,
  EmploymentStatus,
  MaintenanceStatus,
  TurnaroundStatus,
  UserRole,
  VehicleStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requireStaffOperator } from '../common/staff-operator.js';
import { CursorPageQueryDto } from '../common/dto/cursor-page-query.dto.js';
import { TurnaroundItem } from './dto/turnaround.dto.js';

// Preserve atomic checklist, audit and resource writes over the hosted connection.
const TURNAROUND_COMMAND_TRANSACTION_TIMEOUT_MS = 15_000;

const turnaroundView = {
  id: true,
  assignmentId: true,
  vehicleId: true,
  driverId: true,
  status: true,
  cleaningCompletedAt: true,
  inspectionCompletedAt: true,
  refuelingCompletedAt: true,
  issueDescription: true,
  issueReportedAt: true,
  issueResolvedAt: true,
  releasedAt: true,
  createdAt: true,
  updatedAt: true,
  assignment: { select: { bookingId: true } },
} satisfies Prisma.TurnaroundSelect;

@Injectable()
export class TurnaroundService {
  constructor(private readonly prisma: PrismaService) {}

  async current(driverUserId: string) {
    const driver = await this.driverPrincipal(this.prisma, driverUserId);
    const record = await this.prisma.turnaround.findFirst({
      where: { driverId: driver.id, status: { not: TurnaroundStatus.RELEASED } },
      select: turnaroundView,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!record) throw new NotFoundException('No active turnaround was found');
    return record;
  }

  async completeItem(driverUserId: string, turnaroundId: string, item: TurnaroundItem) {
    return this.prisma.$transaction(async tx => {
      await this.lock(tx, turnaroundId);
      const driver = await this.driverPrincipal(tx, driverUserId);
      const record = await tx.turnaround.findUnique({ where: { id: turnaroundId }, select: turnaroundView });
      this.requireOwnedActive(record, driver.id);
      const field = this.itemField(item);
      if (record[field]) return record;
      const now = new Date();
      const checklist = {
        cleaningCompletedAt: record.cleaningCompletedAt,
        inspectionCompletedAt: record.inspectionCompletedAt,
        refuelingCompletedAt: record.refuelingCompletedAt,
        [field]: now,
      };
      const status = this.hasActiveIssue(record)
        ? TurnaroundStatus.BLOCKED
        : this.checklistComplete(checklist) ? TurnaroundStatus.READY : TurnaroundStatus.OPEN;
      return tx.turnaround.update({
        where: { id: turnaroundId },
        data: {
          [field]: now,
          status,
          events: { create: { actorUserId: driverUserId, action: `${item}_COMPLETED` } },
        },
        select: turnaroundView,
      });
    }, { timeout: TURNAROUND_COMMAND_TRANSACTION_TIMEOUT_MS });
  }

  async reportIssue(driverUserId: string, turnaroundId: string, description: string) {
    return this.prisma.$transaction(async tx => {
      await this.lock(tx, turnaroundId);
      const driver = await this.driverPrincipal(tx, driverUserId);
      const record = await tx.turnaround.findUnique({ where: { id: turnaroundId }, select: turnaroundView });
      this.requireOwnedActive(record, driver.id);
      if (this.hasActiveIssue(record)) throw new ConflictException('This turnaround already has an unresolved issue');
      const now = new Date();
      return tx.turnaround.update({
        where: { id: turnaroundId },
        data: {
          status: TurnaroundStatus.BLOCKED,
          issueDescription: description,
          issueReportedAt: now,
          issueResolvedAt: null,
          events: { create: { actorUserId: driverUserId, action: 'ISSUE_REPORTED', reason: description } },
        },
        select: turnaroundView,
      });
    }, { timeout: TURNAROUND_COMMAND_TRANSACTION_TIMEOUT_MS });
  }

  async list(operatorUserId: string, query: CursorPageQueryDto) {
    return this.prisma.$transaction(async tx => {
      await requireStaffOperator(tx, operatorUserId);
      const rows = await tx.turnaround.findMany({
        where: { status: { not: TurnaroundStatus.RELEASED } },
        select: turnaroundView,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      });
      const items = rows.slice(0, query.limit);
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)?.id ?? null : null };
    });
  }

  async resolveIssue(operatorUserId: string, turnaroundId: string, reason: string, ownedDriver = false) {
    return this.prisma.$transaction(async tx => {
      await this.lock(tx, turnaroundId);
      const principal = ownedDriver ? await this.driverPrincipal(tx, operatorUserId) : null;
      if (!ownedDriver) await requireStaffOperator(tx, operatorUserId);
      const record = await tx.turnaround.findUnique({ where: { id: turnaroundId }, select: turnaroundView });
      if (!record || (principal && record.driverId !== principal.id)) throw new NotFoundException('Turnaround not found');
      if (record.status === TurnaroundStatus.RELEASED) return record;
      if (!this.hasActiveIssue(record)) throw new ConflictException('This turnaround has no unresolved issue');
      const status = this.checklistComplete(record) ? TurnaroundStatus.READY : TurnaroundStatus.OPEN;
      return tx.turnaround.update({
        where: { id: turnaroundId },
        data: {
          status,
          issueResolvedAt: new Date(),
          events: { create: { actorUserId: operatorUserId, action: 'ISSUE_RESOLVED', reason } },
        },
        select: turnaroundView,
      });
    }, { timeout: TURNAROUND_COMMAND_TRANSACTION_TIMEOUT_MS });
  }

  async release(operatorUserId: string, turnaroundId: string, reason: string, ownedDriver = false) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(721034)::text`;
      await this.lock(tx, turnaroundId);
      const principal = ownedDriver ? await this.driverPrincipal(tx, operatorUserId) : null;
      if (!ownedDriver) await requireStaffOperator(tx, operatorUserId);
      const record = await tx.turnaround.findUnique({ where: { id: turnaroundId }, select: turnaroundView });
      if (!record || (principal && record.driverId !== principal.id)) throw new NotFoundException('Turnaround not found');
      if (record.status === TurnaroundStatus.RELEASED) return record;
      if (record.status !== TurnaroundStatus.READY || !this.checklistComplete(record) || this.hasActiveIssue(record)) {
        throw new ConflictException('Turnaround checklist and issue review must be complete before release');
      }
      const hold = await tx.resourceHold.findUnique({ where: { assignmentId: record.assignmentId } });
      if (!hold || hold.releasedAt || hold.phase !== 'TURNAROUND') throw new ConflictException('The active turnaround hold is unavailable');
      const [vehicle, driver, maintenanceCount] = await Promise.all([
        tx.vehicle.findUnique({ where: { id: record.vehicleId }, select: { vehicleStatus: true, assignedDriverId: true } }),
        tx.driver.findUnique({ where: { id: record.driverId }, select: { driverStatus: true } }),
        tx.maintenanceRecord.count({ where: { vehicleId: record.vehicleId, maintenanceStatus: { in: [MaintenanceStatus.SCHEDULED, MaintenanceStatus.IN_PROGRESS] } } }),
      ]);
      if (!vehicle || !driver || vehicle.assignedDriverId !== record.driverId ||
          vehicle.vehicleStatus !== VehicleStatus.TURNAROUND || driver.driverStatus !== DriverStatus.TURNAROUND) {
        throw new ConflictException('The designated resources are not in the expected turnaround state');
      }
      if (maintenanceCount > 0) throw new ConflictException('Active maintenance prevents resource release');
      const now = new Date();
      await tx.resourceHold.update({ where: { assignmentId: record.assignmentId }, data: { releasedAt: now } });
      const released = await tx.turnaround.update({
        where: { id: turnaroundId },
        data: {
          status: TurnaroundStatus.RELEASED,
          releasedAt: now,
          events: { create: { actorUserId: operatorUserId, action: 'RELEASED', reason } },
        },
        select: turnaroundView,
      });
      await tx.$queryRaw`SELECT set_config('roamigo.turnaround_release_vehicle', ${record.vehicleId}, true)`;
      await tx.$queryRaw`SELECT set_config('roamigo.turnaround_release_driver', ${record.driverId}, true)`;
      await tx.vehicle.update({ where: { id: record.vehicleId }, data: { vehicleStatus: VehicleStatus.AVAILABLE } });
      await tx.driver.update({ where: { id: record.driverId }, data: { driverStatus: DriverStatus.AVAILABLE } });
      return released;
    }, { timeout: TURNAROUND_COMMAND_TRANSACTION_TIMEOUT_MS });
  }

  private async driverPrincipal(tx: Pick<Prisma.TransactionClient, 'driver'>, userId: string) {
    const driver = await tx.driver.findFirst({
      where: { driverStatus: { not: DriverStatus.INACTIVE }, staff: { is: {
        userId,
        employmentStatus: EmploymentStatus.ACTIVE,
        user: { is: { accountStatus: AccountStatus.ACTIVE, role: { in: [UserRole.STAFF, UserRole.DRIVER] } } },
      } } },
      select: { id: true },
    });
    if (!driver) throw new ForbiddenException('An active Driver profile is required');
    return driver;
  }

  private requireOwnedActive(record: Prisma.TurnaroundGetPayload<{ select: typeof turnaroundView }> | null, driverId: string): asserts record is Prisma.TurnaroundGetPayload<{ select: typeof turnaroundView }> {
    if (!record || record.driverId !== driverId) throw new NotFoundException('Turnaround not found');
    if (record.status === TurnaroundStatus.RELEASED) throw new ConflictException('Turnaround is already released');
  }

  private itemField(item: TurnaroundItem): 'cleaningCompletedAt' | 'inspectionCompletedAt' | 'refuelingCompletedAt' {
    return item === TurnaroundItem.CLEANING ? 'cleaningCompletedAt'
      : item === TurnaroundItem.INSPECTION ? 'inspectionCompletedAt'
      : 'refuelingCompletedAt';
  }

  private checklistComplete(record: { cleaningCompletedAt: Date | null; inspectionCompletedAt: Date | null; refuelingCompletedAt: Date | null }) {
    return Boolean(record.cleaningCompletedAt && record.inspectionCompletedAt && record.refuelingCompletedAt);
  }

  private hasActiveIssue(record: { issueReportedAt: Date | null; issueResolvedAt: Date | null }) {
    return Boolean(record.issueReportedAt && !record.issueResolvedAt);
  }

  private async lock(tx: Prisma.TransactionClient, turnaroundId: string) {
    await tx.$queryRaw`SELECT turnaround_id FROM public.turnaround WHERE turnaround_id = ${turnaroundId}::uuid FOR UPDATE`;
  }
}
