import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { calculateCustomTripTariff, type CustomTripRates } from '../../src/pricing/custom-trip-tariff.js';

const rates: CustomTripRates = { baseRate: '2500.00', minimumFare: '2500.00', includedDistanceKm: '40.00', includedMinutes: 240, ratePerKm: '25.00', ratePerHour: '200.00' };
const input = { vehicleTypeId: 'van', distanceKm: '100.00', drivingMinutes: 180, startDatetime: new Date('2099-10-10T00:00:00Z'), endDatetime: new Date('2099-10-10T08:00:00Z'), plannedStopMinutes: 120 };

describe('Custom Trip tariff', () => {
  it('charges only kilometres and reserved time beyond the included allowances', () => {
    expect(calculateCustomTripTariff(rates, input)).toMatchObject({ distanceCharge: '1500.00', timeCharge: '800.00', total: '4800.00', reservedMinutes: 480, excessMinutes: 240 });
  });

  it('does not charge included allowances twice', () => {
    expect(calculateCustomTripTariff(rates, { ...input, distanceKm: '40.00', endDatetime: new Date('2099-10-10T04:00:00Z'), plannedStopMinutes: 60 })).toMatchObject({ distanceCharge: '0.00', timeCharge: '0.00', total: '2500.00' });
  });

  it('applies the minimum fare as a visible adjustment', () => {
    expect(calculateCustomTripTariff({ ...rates, minimumFare: '5000.00' }, input)).toMatchObject({ minimumFareAdjustment: '200.00', total: '5000.00' });
  });

  it('prorates excess time by the minute using decimal rounding', () => {
    expect(calculateCustomTripTariff(rates, { ...input, distanceKm: '40.00', endDatetime: new Date('2099-10-10T04:01:00Z'), plannedStopMinutes: 60 })).toMatchObject({ excessMinutes: 1, timeCharge: '3.33', total: '2503.33' });
  });

  it('rounds fractional-cent distance charges half up', () => {
    expect(calculateCustomTripTariff({ ...rates, ratePerKm: '0.50' }, { ...input, distanceKm: '40.01', endDatetime: new Date('2099-10-10T04:00:00Z'), plannedStopMinutes: 60 })).toMatchObject({ distanceCharge: '0.01', total: '2500.01' });
  });

  it('uses a category-specific tariff for the same route and schedule', () => {
    const sedan = calculateCustomTripTariff({ ...rates, baseRate: '1500.00', minimumFare: '1500.00', ratePerKm: '15.00', ratePerHour: '100.00' }, { ...input, vehicleTypeId: 'sedan' });
    expect(sedan.total).toBe('2800.00');
    expect(calculateCustomTripTariff(rates, input).total).toBe('4800.00');
  });

  it('rejects incomplete or invalid rate cards', () => {
    for (const changed of [{ minimumFare: null }, { ratePerKm: '-1' }, { ratePerHour: 'NaN' }, { includedMinutes: 1441 }]) expect(() => calculateCustomTripTariff({ ...rates, ...changed }, input)).toThrow(ConflictException);
  });

  it('rejects missing or malformed server route evidence', () => {
    for (const changed of [{ distanceKm: '' }, { distanceKm: '-1' }, { drivingMinutes: NaN }]) expect(() => calculateCustomTripTariff(rates, { ...input, ...changed })).toThrow(BadRequestException);
  });

  it('rejects a schedule that cannot fit driving and planned stops', () => {
    expect(() => calculateCustomTripTariff(rates, { ...input, endDatetime: new Date('2099-10-10T04:00:00Z') })).toThrow(/schedule is too short/);
  });

  it('requires Staff quotation for trips longer than 24 hours', () => {
    expect(() => calculateCustomTripTariff(rates, { ...input, endDatetime: new Date('2099-10-11T00:01:00Z') })).toThrow(/Staff quotation/);
  });

  it('rejects amounts outside the stored currency range', () => {
    expect(() => calculateCustomTripTariff({ ...rates, ratePerKm: '9999999999.99' }, input)).toThrow(/Staff quotation/);
  });
});
