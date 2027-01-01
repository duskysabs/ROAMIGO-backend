import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

export const CUSTOM_TRIP_TARIFF_VERSION = 'custom-trip-tariff-v1';
export const customTripRateFields = ['minimumFare', 'includedDistanceKm', 'includedMinutes', 'ratePerKm', 'ratePerHour'] as const;
const maximumAmount = new Prisma.Decimal('9999999999.99');

export type CustomTripRates = {
  baseRate: string | number | Prisma.Decimal;
  minimumFare: string | number | Prisma.Decimal | null;
  includedDistanceKm: string | number | Prisma.Decimal | null;
  includedMinutes: number | null;
  ratePerKm: string | number | Prisma.Decimal | null;
  ratePerHour: string | number | Prisma.Decimal | null;
};

export type CustomTripBreakdown = {
  modelVersion: typeof CUSTOM_TRIP_TARIFF_VERSION;
  vehicleTypeId: string;
  basePrice: string;
  minimumFare: string;
  includedDistanceKm: string;
  includedMinutes: number;
  ratePerKm: string;
  ratePerHour: string;
  distanceKm: string;
  reservedMinutes: number;
  excessDistanceKm: string;
  excessMinutes: number;
  distanceCharge: string;
  timeCharge: string;
  minimumFareAdjustment: string;
  total: string;
};

function amount(value: string | number | Prisma.Decimal | null | undefined) {
  if (value === null || value === undefined) throw new ConflictException('A complete Custom Trip rate card is required for this vehicle category. Contact Staff.');
  let parsed: Prisma.Decimal;
  try { parsed = new Prisma.Decimal(value); }
  catch { throw new ConflictException('The vehicle category rate card is invalid. Contact Staff.'); }
  if (!parsed.isFinite() || parsed.isNegative() || parsed.greaterThan(maximumAmount)) throw new ConflictException('The vehicle category rate card is invalid. Contact Staff.');
  return parsed;
}

export function calculateCustomTripTariff(rates: CustomTripRates, input: {
  vehicleTypeId: string; distanceKm: string; drivingMinutes: number;
  startDatetime: Date; endDatetime: Date; plannedStopMinutes: number;
}): CustomTripBreakdown {
  const basePrice = amount(rates.baseRate);
  const minimumFare = amount(rates.minimumFare);
  const includedDistance = amount(rates.includedDistanceKm);
  const ratePerKm = amount(rates.ratePerKm);
  const ratePerHour = amount(rates.ratePerHour);
  const includedMinutes = rates.includedMinutes;
  if (minimumFare.isZero() || typeof includedMinutes !== 'number' || !Number.isSafeInteger(includedMinutes) || includedMinutes < 0 || includedMinutes > 1440) throw new ConflictException('A complete Custom Trip rate card is required for this vehicle category. Contact Staff.');
  const elapsed = input.endDatetime.getTime() - input.startDatetime.getTime();
  if (!Number.isFinite(elapsed) || elapsed <= 0) throw new BadRequestException('Return must be after departure.');
  if (elapsed > 24 * 60 * 60_000) throw new BadRequestException({ code: 'CUSTOM_TRIP_MANUAL_QUOTE_REQUIRED', message: 'Trips longer than 24 hours need a Staff quotation. Contact Staff about your schedule.' });
  if (!/^\d+(?:\.\d{1,2})?$/.test(input.distanceKm) || !Number.isSafeInteger(input.drivingMinutes) || input.drivingMinutes < 0 || !Number.isSafeInteger(input.plannedStopMinutes) || input.plannedStopMinutes < 0) throw new BadRequestException('Verified route distance and duration are required. Retry the quotation.');
  if (elapsed < (input.drivingMinutes + input.plannedStopMinutes) * 60_000) throw new BadRequestException('Your schedule is too short for the estimated drive and planned stops. Choose a later return.');
  const distance = new Prisma.Decimal(input.distanceKm);
  const reservedMinutes = Math.ceil(elapsed / 60_000);
  const excessDistance = Prisma.Decimal.max(0, distance.minus(includedDistance));
  const excessMinutes = Math.max(0, reservedMinutes - includedMinutes);
  const distanceCharge = excessDistance.times(ratePerKm).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const timeCharge = new Prisma.Decimal(excessMinutes).times(ratePerHour).dividedBy(60).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const subtotal = basePrice.plus(distanceCharge).plus(timeCharge);
  const total = Prisma.Decimal.max(minimumFare, subtotal);
  if (total.greaterThan(maximumAmount)) throw new BadRequestException('This trip needs a Staff quotation.');
  return {
    modelVersion: CUSTOM_TRIP_TARIFF_VERSION, vehicleTypeId: input.vehicleTypeId,
    basePrice: basePrice.toFixed(2), minimumFare: minimumFare.toFixed(2),
    includedDistanceKm: includedDistance.toFixed(2), includedMinutes,
    ratePerKm: ratePerKm.toFixed(2), ratePerHour: ratePerHour.toFixed(2),
    distanceKm: distance.toFixed(2), reservedMinutes,
    excessDistanceKm: excessDistance.toFixed(2), excessMinutes,
    distanceCharge: distanceCharge.toFixed(2), timeCharge: timeCharge.toFixed(2),
    minimumFareAdjustment: total.minus(subtotal).toFixed(2), total: total.toFixed(2),
  };
}
