import { randomUUID } from 'node:crypto';
import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { BookingTransitionConflict } from '../bookings/booking-transition.policy.js';
import { bookingAttemptStates } from '../bookings/booking-command-failure.js';
import type { BookingCommandMetadata } from './booking-command-audit.decorator.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const auditReference = (value: unknown): string | null => typeof value === 'string' && uuid.test(value) ? value : null;

@Injectable()
export class BookingCommandAuditService {
  private readonly logger = new Logger(BookingCommandAuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  async record(metadata: BookingCommandMetadata, actorUserId: string, reference: unknown, error: unknown) {
    const reportedStatus = error instanceof HttpException ? error.getStatus() : 500;
    const status = reportedStatus >= 400 && reportedStatus <= 599 ? reportedStatus : 500;
    const reason = error instanceof BookingTransitionConflict ? 'INVALID_BOOKING_TRANSITION'
      : status === 400 || status === 422 ? 'INVALID_REQUEST'
      : status === 401 ? 'AUTHENTICATION_REQUIRED' : status === 403 ? 'FORBIDDEN'
      : status === 404 ? 'NOT_FOUND' : status === 409 ? 'STATE_CONFLICT'
      : status === 429 ? 'RATE_LIMITED' : 'COMMAND_ERROR';
    const id = randomUUID();
    const states = bookingAttemptStates(error);
    try {
      // Use the root client so evidence is independent of the command's write
      // transaction. Server errors do not imply its outcome is a rejection.
      await this.prisma.bookingCommandAttempt.create({ data: {
        id, actorUserId, command: metadata.command, subjectType: metadata.subject,
        requestedReference: auditReference(reference),
        outcome: status >= 400 && status < 500 ? 'REJECTED' : 'ERROR',
        reasonCode: reason, httpStatus: status,
        previousState: states?.previousState ?? null,
        nextState: states?.nextState ?? null,
      } });
    } catch {
      this.logger.error(JSON.stringify({ event: 'booking_command_audit.unavailable', command: metadata.command, attemptId: id }));
      throw new ServiceUnavailableException({ code: 'COMMAND_AUDIT_UNAVAILABLE', message: 'Unable to record the command outcome. Check the current booking before retrying.' });
    }
  }
}
