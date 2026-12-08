import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

export const ADVANCE_POLICY_ID = '00000000-0000-4000-8000-000000000115';
export const BOOKING_TIMEZONE = 'Asia/Manila';
export type AdvancePolicyRow = {
  id: string;
  minimumAdvanceDays: number;
  version: number;
  updatedAt: Date;
};
type PolicyClient = Pick<Prisma.TransactionClient, '$queryRaw'>;

export function manilaDate(value: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BOOKING_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const part = (type: string) => parts.find(item => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function advancePolicyContract(row: AdvancePolicyRow, now = new Date()) {
  const serverDate = manilaDate(now);
  const earliest = new Date(`${serverDate}T00:00:00.000Z`);
  earliest.setUTCDate(earliest.getUTCDate() + row.minimumAdvanceDays);
  return {
    minimumAdvanceDays: row.minimumAdvanceDays,
    timezone: BOOKING_TIMEZONE,
    serverDate,
    earliestDepartureDate: earliest.toISOString().slice(0, 10),
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function readAdvancePolicy(client: PolicyClient) {
  try {
    const rows = await client.$queryRaw<AdvancePolicyRow[]>`
      SELECT booking_advance_policy_id AS id, minimum_advance_days AS "minimumAdvanceDays",
             version, updated_at AS "updatedAt"
      FROM public.booking_advance_policy
      WHERE booking_advance_policy_id = ${ADVANCE_POLICY_ID}::uuid`;
    const row = rows[0];
    if (!row || !Number.isInteger(row.minimumAdvanceDays) || row.minimumAdvanceDays < 1 || row.minimumAdvanceDays > 3650 ||
        !Number.isInteger(row.version) || row.version < 1 || !(row.updatedAt instanceof Date) || !Number.isFinite(row.updatedAt.getTime())) {
      throw new Error('Booking advance policy is missing or invalid');
    }
    return row;
  } catch {
    throw new ServiceUnavailableException({
      code: 'BOOKING_ADVANCE_POLICY_UNAVAILABLE',
      message: 'Booking notice settings are temporarily unavailable. Please try again.',
    });
  }
}

export async function assertAdvanceNotice(client: PolicyClient, departure: string, lock = false) {
  if (lock) await client.$queryRaw`SELECT pg_advisory_xact_lock_shared(190017)::text`;
  const policy = advancePolicyContract(await readAdvancePolicy(client));
  const start = new Date(departure);
  if (!Number.isFinite(start.getTime()) || manilaDate(start) < policy.earliestDepartureDate) {
    throw new BadRequestException({
      code: 'BOOKING_ADVANCE_NOTICE_REQUIRED',
      message: `Book at least ${policy.minimumAdvanceDays} calendar days in advance. The earliest departure date is ${policy.earliestDepartureDate} (${policy.timezone}).`,
      policy,
    });
  }
}
