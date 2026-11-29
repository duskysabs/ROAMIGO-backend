import { BookingStatus } from '../generated/prisma/enums.js';

type AttemptStates = { previousState: BookingStatus; nextState: BookingStatus };
const states = new WeakMap<Error, AttemptStates>();
const known = new Set<string>(Object.values(BookingStatus));

// Keep trusted audit context off exception response bodies. Ownership checks
// must precede attaching state read from a protected booking.
export function withBookingAttemptStates<T extends Error>(error: T, previousState: BookingStatus, nextState: BookingStatus): T {
  if (known.has(previousState) && known.has(nextState)) states.set(error, { previousState, nextState });
  return error;
}

export function bookingAttemptStates(error: unknown): AttemptStates | undefined {
  return error instanceof Error ? states.get(error) : undefined;
}
