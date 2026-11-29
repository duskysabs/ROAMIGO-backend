import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { BookingStatus } from '../../src/generated/prisma/enums.js';
import { assertBookingTransition } from '../../src/bookings/booking-transition.policy.js';

const permitted = new Set([
  'DRAFT>AWAITING_PAYMENT', 'DRAFT>BOOKING_REVIEW',
  'BOOKING_REVIEW>AWAITING_PAYMENT', 'BOOKING_REVIEW>CANCELLED', 'BOOKING_REVIEW>REJECTED',
  'AWAITING_PAYMENT>PAID_AWAITING_ASSIGNMENT', 'AWAITING_PAYMENT>CANCELLED',
  'PAID_AWAITING_ASSIGNMENT>CONFIRMED', 'RECOVERY_REQUIRED>CONFIRMED',
  'CONFIRMED>DISPATCHED', 'DISPATCHED>IN_PROGRESS', 'DISPATCHED>RECOVERY_REQUIRED',
  'IN_PROGRESS>COMPLETED',
]);

describe('Authoritative booking transition matrix', () => {
  for (const previous of Object.values(BookingStatus)) {
    for (const next of Object.values(BookingStatus)) {
      const allowed = permitted.has(`${previous}>${next}`);
      it(`${allowed ? 'allows' : 'rejects'} ${previous} to ${next}`, () => {
        const transition = () => assertBookingTransition(previous, next);
        if (allowed) expect(transition).not.toThrow();
        else expect(transition).toThrow(ConflictException);
      });
    }
  }

  it('rejects unknown states with a stable conflict code', () => {
    for (const previous of ['UNKNOWN', '__proto__', 'constructor']) {
      try {
        assertBookingTransition(previous as BookingStatus, BookingStatus.AWAITING_PAYMENT);
        expect.fail('Unknown booking states must be rejected');
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).getStatus()).toBe(409);
        expect((error as ConflictException).getResponse()).toEqual({
          code: 'INVALID_BOOKING_TRANSITION', message: 'Booking state transition is not allowed',
        });
      }
    }
  });
});
