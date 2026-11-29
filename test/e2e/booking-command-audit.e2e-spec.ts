import { BadRequestException, ForbiddenException, type INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookingCommandAuditModule } from '../../src/booking-audit/booking-command-audit.module.js';
import { BookingsController } from '../../src/bookings/bookings.controller.js';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { BookingReviewsService } from '../../src/bookings/booking-reviews.service.js';
import { UnpaidCancellationsService } from '../../src/bookings/unpaid-cancellations.service.js';
import { BookingTransitionConflict } from '../../src/bookings/booking-transition.policy.js';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { BookingStatus, UserRole } from '../../src/generated/prisma/enums.js';

describe('Rejected command HTTP audit boundary', () => {
  let app: INestApplication;
  const actor = '00000000-0000-4000-8000-000000000001';
  const booking = '00000000-0000-4000-8000-000000000002';
  const create = vi.fn(); const cancel = vi.fn(); const getUser = vi.fn();
  let log: ReturnType<typeof vi.spyOn>;
  beforeAll(async () => {
    log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      imports: [BookingCommandAuditModule], controllers: [BookingsController], providers: [
        { provide: BookingsService, useValue: {} }, { provide: BookingReviewsService, useValue: {} },
        { provide: UnpaidCancellationsService, useValue: { cancel } }, { provide: AuthService, useValue: { getUser } },
      ],
    }).overrideProvider(PrismaService).useValue({ bookingCommandAttempt: { create } }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  beforeEach(() => {
    create.mockReset().mockResolvedValue({}); cancel.mockReset();
    getUser.mockReset().mockResolvedValue({ id: actor, profile: { role: UserRole.CUSTOMER } });
  });
  afterAll(async () => { await app.close(); log.mockRestore(); });
  const send = () => request(app.getHttpServer()).post(`/bookings/${booking}/cancel`).set('Authorization', 'Bearer synthetic');

  it('persists a rejected transition before returning the original conflict', async () => {
    cancel.mockRejectedValue(new BookingTransitionConflict(BookingStatus.COMPLETED, BookingStatus.CANCELLED));
    const response = await send().send({ reason: 'Synthetic cancellation' }).expect(409);
    expect(response.body.code).toBe('INVALID_BOOKING_TRANSITION');
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: actor, requestedReference: booking,
      command: 'CANCEL_UNPAID', previousState: BookingStatus.COMPLETED, nextState: BookingStatus.CANCELLED }) });
  });

  it('records validation rejection without invoking the mutation or copying injected fields', async () => {
    await send().send({ reason: 'private cancellation', actorUserId: 'forged', token: 'secret' }).expect(400);
    expect(cancel).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: actor, reasonCode: 'INVALID_REQUEST', httpStatus: 400 }) });
    expect(JSON.stringify(create.mock.calls)).not.toMatch(/private cancellation|forged|secret/);
  });

  it('records service-level denial without querying or exposing the requested booking', async () => {
    cancel.mockRejectedValue(new ForbiddenException('internal ownership detail'));
    await send().send({ reason: 'Synthetic request' }).expect(403);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ requestedReference: booking, reasonCode: 'FORBIDDEN', previousState: null, nextState: null }) });
    expect(JSON.stringify(create.mock.calls)).not.toContain('internal ownership detail');
  });

  it('does not add rejection records for successful replay', async () => {
    cancel.mockResolvedValue({ bookingId: booking, bookingStatus: 'CANCELLED' });
    await send().send({ reason: 'Synthetic replay' }).expect(201);
    expect(create).not.toHaveBeenCalled();
  });

  it('leaves authentication and role-guard denials outside the business ledger', async () => {
    await request(app.getHttpServer()).post(`/bookings/${booking}/cancel`).send({ reason: 'Synthetic' }).expect(401);
    getUser.mockResolvedValue({ id: actor, profile: { role: UserRole.DRIVER } });
    await send().send({ reason: 'Synthetic' }).expect(403);
    expect(create).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
  });

  it('returns safe unavailability when the independent audit write fails', async () => {
    cancel.mockRejectedValue(new BadRequestException('Synthetic invalid request'));
    create.mockRejectedValue(new Error('private database detail'));
    const response = await send().send({ reason: 'Synthetic request' }).expect(503);
    expect(response.body.code).toBe('COMMAND_AUDIT_UNAVAILABLE');
    expect(JSON.stringify(response.body)).not.toContain('private database detail');
  });

  it('labels unexpected response errors as ERROR rather than proving rollback', async () => {
    cancel.mockRejectedValue(new Error('unexpected synthetic failure'));
    await send().send({ reason: 'Synthetic request' }).expect(500);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ outcome: 'ERROR', reasonCode: 'COMMAND_ERROR', httpStatus: 500 }) });
  });
});
