import { BadRequestException, ForbiddenException, Logger, RequestMethod, ServiceUnavailableException } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { BookingStatus } from '../../src/generated/prisma/enums.js';
import { BookingTransitionConflict } from '../../src/bookings/booking-transition.policy.js';
import { withBookingAttemptStates } from '../../src/bookings/booking-command-failure.js';
import { BookingCommandAuditService } from '../../src/booking-audit/booking-command-audit.service.js';
import { BookingCommandAuditInterceptor } from '../../src/booking-audit/booking-command-audit.interceptor.js';
import { BOOKING_COMMAND_AUDIT, type BookingCommandMetadata } from '../../src/booking-audit/booking-command-audit.decorator.js';
import { BookingsController } from '../../src/bookings/bookings.controller.js';
import { FaceToFaceBookingsController } from '../../src/bookings/face-to-face-bookings.controller.js';
import { BookingReviewsController } from '../../src/bookings/booking-reviews.controller.js';
import { PaymentsController } from '../../src/payments/payments.controller.js';
import { AssignmentsController } from '../../src/assignments/assignments.controller.js';
import { DriverController, DriverResponseController } from '../../src/driver/driver.controller.js';

const actor = '00000000-0000-4000-8000-000000000001';
const reference = '00000000-0000-4000-8000-000000000002';
const metadata: BookingCommandMetadata = { command: 'CANCEL_UNPAID', subject: 'BOOKING', reference: { source: 'params', key: 'bookingId' } };

function setup() {
  const create = vi.fn().mockResolvedValue({});
  const service = new BookingCommandAuditService({ bookingCommandAttempt: { create } } as never);
  return { create, service };
}

describe('Rejected booking command audit', () => {
  it('marks every user HTTP mutation and keeps provider callbacks outside user audit', () => {
    const reflector = new Reflector();
    const writes = new Set([RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE]);
    let count = 0;
    for (const controller of [BookingsController, FaceToFaceBookingsController, BookingReviewsController, PaymentsController, AssignmentsController, DriverController, DriverResponseController]) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        if (name === 'constructor') continue;
        const method: unknown = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value;
        if (typeof method !== 'function' || !writes.has(reflector.get<RequestMethod>(METHOD_METADATA, method))) continue;
        if (controller === PaymentsController && name === 'webhook') {
          expect(reflector.get(BOOKING_COMMAND_AUDIT, method)).toBeUndefined();
          continue;
        }
        expect(reflector.get(BOOKING_COMMAND_AUDIT, method), `${controller.name}.${name}`).toBeDefined();
        count++;
      }
    }
    expect(count).toBe(25);
  });

  it('records safe state evidence without serializing private exception detail', async () => {
    const { create, service } = setup();
    await service.record(metadata, actor, reference, new BookingTransitionConflict(BookingStatus.COMPLETED, BookingStatus.CANCELLED));
    expect(create).toHaveBeenCalledWith({ data: {
      id: expect.any(String), actorUserId: actor, command: 'CANCEL_UNPAID', subjectType: 'BOOKING', requestedReference: reference,
      outcome: 'REJECTED', reasonCode: 'INVALID_BOOKING_TRANSITION', httpStatus: 409,
      previousState: BookingStatus.COMPLETED, nextState: BookingStatus.CANCELLED,
    } });
  });

  it('does not guess states, look up ownership or copy arbitrary reference values', async () => {
    const { create, service } = setup();
    await service.record(metadata, actor, 'private text', new ForbiddenException('private reason with a credential'));
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ requestedReference: null, reasonCode: 'FORBIDDEN', previousState: null, nextState: null }) });
    expect(JSON.stringify(create.mock.calls)).not.toContain('private');
  });

  it('retains trusted observed states without changing the original response body', async () => {
    const { create, service } = setup();
    const error = new BadRequestException('Booking review was already resolved');
    const response = error.getResponse();
    withBookingAttemptStates(error, BookingStatus.COMPLETED, BookingStatus.AWAITING_PAYMENT);
    await service.record(metadata, actor, reference, error);
    expect(error.getResponse()).toEqual(response);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ previousState: BookingStatus.COMPLETED, nextState: BookingStatus.AWAITING_PAYMENT }) });
  });

  it('does not label an unexpected error as a confirmed business rejection', async () => {
    const { create, service } = setup();
    await service.record(metadata, actor, reference, new Error('provider secret'));
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ outcome: 'ERROR', reasonCode: 'COMMAND_ERROR', httpStatus: 500 }) });
    expect(JSON.stringify(create.mock.calls)).not.toContain('provider secret');
  });

  it('returns a safe unavailable outcome when audit storage fails', async () => {
    const { create, service } = setup(); create.mockRejectedValue(new Error('database credential'));
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      await expect(service.record(metadata, actor, reference, new BadRequestException('private request'))).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/database credential|private request/);
    } finally { log.mockRestore(); }
  });

  it('waits for a durable write before returning the original command rejection', async () => {
    const { service, create } = setup(); let finish!: (value: object) => void;
    create.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const interceptor = new BookingCommandAuditInterceptor({ get: () => metadata } as unknown as Reflector, service);
    const context = { getHandler: () => undefined, getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: { id: actor }, params: { bookingId: reference }, body: { actorUserId: 'forged', token: 'secret' } }) }) };
    const error = new BadRequestException('Original command rejection');
    const result = lastValueFrom(interceptor.intercept(context as never, { handle: () => throwError(() => error) }));
    const rejection = expect(result).rejects.toBe(error);
    expect(create).toHaveBeenCalledOnce(); finish({}); await rejection;
    expect(JSON.stringify(create.mock.calls)).not.toMatch(/forged|secret/);
  });

  it('leaves success and unmarked requests outside the failure ledger', async () => {
    const { service, create } = setup();
    const interceptor = new BookingCommandAuditInterceptor({ get: () => metadata } as unknown as Reflector, service);
    const context = { getHandler: () => undefined, getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: { id: actor }, params: {} }) }) };
    expect(await lastValueFrom(interceptor.intercept(context as never, { handle: () => of({ id: 'success' }) }))).toEqual({ id: 'success' });
    const unmarked = new BookingCommandAuditInterceptor({ get: () => undefined } as unknown as Reflector, service);
    const error = new Error('Unmarked route error');
    await expect(lastValueFrom(unmarked.intercept(context as never, { handle: () => throwError(() => error) }))).rejects.toBe(error);
    expect(create).not.toHaveBeenCalled();
  });
});
