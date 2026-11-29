import { ConflictException } from '@nestjs/common';
import { BookingStatus } from '../generated/prisma/enums.js';
import { withBookingAttemptStates } from './booking-command-failure.js';

// Only implemented command paths may advance bookings. Persisted schema states
// alone do not authorize expiry, paid cancellation or another future workflow.
const targets: Readonly<Record<BookingStatus, readonly BookingStatus[]>> = {
  DRAFT: [BookingStatus.AWAITING_PAYMENT, BookingStatus.BOOKING_REVIEW],
  SUBMITTED: [],
  VALIDATED: [],
  AWAITING_PAYMENT: [BookingStatus.PAID_AWAITING_ASSIGNMENT, BookingStatus.CANCELLED],
  PAID_AWAITING_ASSIGNMENT: [BookingStatus.CONFIRMED],
  RECOVERY_REQUIRED: [BookingStatus.CONFIRMED],
  BOOKING_REVIEW: [BookingStatus.AWAITING_PAYMENT, BookingStatus.CANCELLED, BookingStatus.REJECTED],
  CONFIRMED: [BookingStatus.DISPATCHED],
  DISPATCHED: [BookingStatus.IN_PROGRESS, BookingStatus.RECOVERY_REQUIRED],
  IN_PROGRESS: [BookingStatus.COMPLETED],
  COMPLETED: [],
  CANCELLED: [],
  REJECTED: [],
  EXPIRED: [],
};

export class BookingTransitionConflict extends ConflictException {
  constructor(readonly previousState: BookingStatus, readonly nextState: BookingStatus) {
    super({ code: 'INVALID_BOOKING_TRANSITION', message: 'Booking state transition is not allowed' });
    withBookingAttemptStates(this, previousState, nextState);
  }
}

export function assertBookingTransition(previous: BookingStatus, next: BookingStatus): void {
  if (!Object.hasOwn(targets, previous) || !targets[previous].includes(next)) {
    throw new BookingTransitionConflict(previous, next);
  }
}
