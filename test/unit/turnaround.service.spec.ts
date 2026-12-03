import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TurnaroundItem } from '../../src/driver/dto/turnaround.dto.js';
import { TurnaroundService } from '../../src/driver/turnaround.service.js';
import { DriverStatus, TurnaroundStatus, VehicleStatus } from '../../src/generated/prisma/enums.js';

function setup() {
  const record = {
    id: 'turnaround-1', assignmentId: 'assignment-1', vehicleId: 'vehicle-1', driverId: 'driver-1',
    status: TurnaroundStatus.OPEN, cleaningCompletedAt: null, inspectionCompletedAt: null,
    refuelingCompletedAt: null, issueDescription: null, issueReportedAt: null,
    issueResolvedAt: null, releasedAt: null, createdAt: new Date(), updatedAt: new Date(),
    assignment: { bookingId: 'booking-1' },
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    userProfile: { findUnique: vi.fn().mockResolvedValue({
      accountStatus: 'ACTIVE', role: 'STAFF', staff: { id: 'staff-1', employmentStatus: 'ACTIVE', driver: null },
    }) },
    turnaround: {
      findFirst: vi.fn().mockResolvedValue(record), findUnique: vi.fn().mockResolvedValue(record),
      findMany: vi.fn().mockResolvedValue([record]),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...record, ...data, events: undefined })),
    },
    driver: {
      findFirst: vi.fn().mockResolvedValue({ id: 'driver-1' }),
      findUnique: vi.fn().mockResolvedValue({ driverStatus: DriverStatus.TURNAROUND }),
      update: vi.fn(),
    },
    vehicle: {
      findUnique: vi.fn().mockResolvedValue({ vehicleStatus: VehicleStatus.TURNAROUND, assignedDriverId: 'driver-1' }),
      update: vi.fn(),
    },
    resourceHold: {
      findUnique: vi.fn().mockResolvedValue({ assignmentId: 'assignment-1', phase: 'TURNAROUND', releasedAt: null }),
      update: vi.fn(),
    },
    maintenanceRecord: { count: vi.fn().mockResolvedValue(0) },
  };
  const prisma = { ...tx, $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
  return { record, tx, prisma, service: new TurnaroundService(prisma as never) };
}

describe('TurnaroundService', () => {
  it('records owned checklist items and becomes ready on the final item', async () => {
    const { record, tx, service } = setup();
    record.cleaningCompletedAt = new Date();
    record.inspectionCompletedAt = new Date();
    await service.completeItem('driver-user', record.id, TurnaroundItem.REFUELING);
    expect(tx.turnaround.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      status: TurnaroundStatus.READY,
      events: { create: { actorUserId: 'driver-user', action: 'REFUELING_COMPLETED' } },
    }) }));
  });

  it('does not disclose another Driver turnaround', async () => {
    const { record, service } = setup();
    record.driverId = 'another-driver';
    await expect(service.completeItem('driver-user', record.id, TurnaroundItem.CLEANING)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('blocks release when an issue is reported', async () => {
    const { record, tx, service } = setup();
    await service.reportIssue('driver-user', record.id, 'Synthetic tyre concern');
    expect(tx.turnaround.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      status: TurnaroundStatus.BLOCKED, issueDescription: 'Synthetic tyre concern',
    }) }));
  });

  it('releases ready resources and their hold atomically', async () => {
    const { record, tx, prisma, service } = setup();
    record.status = TurnaroundStatus.READY;
    record.cleaningCompletedAt = new Date();
    record.inspectionCompletedAt = new Date();
    record.refuelingCompletedAt = new Date();
    await service.release('operator-user', record.id, 'All readiness checks reviewed');
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 15_000 });
    expect(tx.resourceHold.update).toHaveBeenCalledWith({ where: { assignmentId: 'assignment-1' }, data: { releasedAt: expect.any(Date) } });
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.vehicle.update).toHaveBeenCalledWith({ where: { id: 'vehicle-1' }, data: { vehicleStatus: VehicleStatus.AVAILABLE } });
    expect(tx.driver.update).toHaveBeenCalledWith({ where: { id: 'driver-1' }, data: { driverStatus: DriverStatus.AVAILABLE } });
    expect(tx.turnaround.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: TurnaroundStatus.RELEASED }) }));
  });

  it('refuses release while maintenance is active', async () => {
    const { record, tx, service } = setup();
    record.status = TurnaroundStatus.READY;
    record.cleaningCompletedAt = new Date();
    record.inspectionCompletedAt = new Date();
    record.refuelingCompletedAt = new Date();
    tx.maintenanceRecord.count.mockResolvedValue(1);
    await expect(service.release('operator-user', record.id, 'Checks complete')).rejects.toBeInstanceOf(ConflictException);
    expect(tx.resourceHold.update).not.toHaveBeenCalled();
  });

  it('lets the owning active Driver release ready resources with an audit', async () => {
    const { record, tx, service } = setup();
    record.status = TurnaroundStatus.READY;
    record.cleaningCompletedAt = record.inspectionCompletedAt = record.refuelingCompletedAt = new Date();
    await service.release('driver-user', record.id, 'Checks done, ready for bookings', true);
    expect(tx.userProfile.findUnique).not.toHaveBeenCalled();
    expect(tx.turnaround.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      events: { create: { actorUserId: 'driver-user', action: 'RELEASED', reason: 'Checks done, ready for bookings' } },
    }) }));
    expect(tx.driver.update).toHaveBeenCalled();
  });

  it('denies Driver release of another Driver resources before any write', async () => {
    const { record, tx, service } = setup();
    record.driverId = 'other-driver';
    await expect(service.release('driver-user', record.id, 'Ready for bookings', true)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.resourceHold.update).not.toHaveBeenCalled();
  });

  it('keeps Driver release blocked by incomplete checks and maintenance', async () => {
    const { record, tx, service } = setup();
    await expect(service.release('driver-user', record.id, 'Ready for bookings', true)).rejects.toBeInstanceOf(ConflictException);
    record.status = TurnaroundStatus.READY;
    record.cleaningCompletedAt = record.inspectionCompletedAt = record.refuelingCompletedAt = new Date();
    tx.maintenanceRecord.count.mockResolvedValue(1);
    await expect(service.release('driver-user', record.id, 'Ready for bookings', true)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.resourceHold.update).not.toHaveBeenCalled();
  });

  it('requires ownership for Driver issue resolution', async () => {
    const { record, tx, service } = setup();
    record.issueReportedAt = new Date();
    record.driverId = 'other-driver';
    await expect(service.resolveIssue('driver-user', record.id, 'Issue repaired', true)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.turnaround.update).not.toHaveBeenCalled();
  });
});
