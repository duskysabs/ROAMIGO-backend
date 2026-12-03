import { BadRequestException } from '@nestjs/common';

export type DeadlinePolicy = { id: string; daysBefore: number; cutoffMinute: number | null; lateBookingMode: string; graceMinutes: number };

export function requiresPaymentDeadlineReview(snapshot: unknown): boolean {
  return snapshot !== null && typeof snapshot === 'object' && !Array.isArray(snapshot)
    && 'requiresPaymentReview' in snapshot && snapshot.requiresPaymentReview === true;
}

export function paymentDeadline(policy: DeadlinePolicy, departure: Date, submittedAt: Date): Date {
  if (!Number.isFinite(departure.getTime()) || !Number.isFinite(submittedAt.getTime()) || departure <= submittedAt) throw new BadRequestException('Departure must be in the future');
  const manila = new Date(departure.getTime() + 8 * 60 * 60 * 1000);
  manila.setUTCDate(manila.getUTCDate() - policy.daysBefore);
  if (policy.cutoffMinute !== null) manila.setUTCHours(Math.floor(policy.cutoffMinute / 60), policy.cutoffMinute % 60, 0, 0);
  const due = new Date(manila.getTime() - 8 * 60 * 60 * 1000);
  if (due >= departure) throw new BadRequestException('The configured payment cutoff must be before departure');
  if (due > submittedAt) return due;
  if (policy.lateBookingMode === 'REVIEW') return due;
  if (policy.lateBookingMode !== 'GRACE') throw new BadRequestException('The payment cutoff has passed for this schedule');
  const grace = new Date(submittedAt.getTime() + policy.graceMinutes * 60 * 1000);
  if (grace >= departure) throw new BadRequestException('The configured payment grace period must end before departure');
  return grace;
}
