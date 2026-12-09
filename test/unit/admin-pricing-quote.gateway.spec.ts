import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { BookingType, StopType } from '../../src/generated/prisma/enums.js';
import { AdminPricingQuoteGateway } from '../../src/pricing/pricing-quote.gateway.js';

describe('AdminPricingQuoteGateway', () => {
  const input = {
    bookingType: BookingType.CUSTOM_TRIP,
    vehicleTypeId: 'vehicle-type-id',
    startDatetime: new Date('2026-10-08T08:00:00Z'),
    endDatetime: new Date('2026-10-08T10:00:00Z'),
    passengerCount: 2,
    stops: [{ stopType: StopType.PICKUP, latitude: 14.6, longitude: 120.9 }],
    routeDistanceKm: '20.00', routeDurationMinutes: 60,
  };

  it('uses the selected category rate card for a trip within its included allowances', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'config-id', baseRate: '1250.00', minimumFare: '1250.00', includedDistanceKm: '40.00', includedMinutes: 120, ratePerKm: '20.00', ratePerHour: '200.00' }]);
    const gateway = new AdminPricingQuoteGateway({ pricingConfiguration: { findMany } } as never);
    await expect(gateway.quote(input)).resolves.toMatchObject({ pricingConfigurationId: 'config-id', finalQuotedPrice: '1250.00', totalDistanceKm: '20.00', modelVersion: 'custom-trip-tariff-v1' });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ vehicleTypeId: input.vehicleTypeId }) }));
  });

  it('adds the configured vehicle adjustment to a package base price', async () => {
    const gateway = new AdminPricingQuoteGateway({ pricingConfiguration: { findMany: vi.fn().mockResolvedValue([{ id: 'config-id', baseRate: '300.00' }]) } } as never);
    await expect(gateway.quote({ ...input, routeDurationMinutes: undefined, bookingType: BookingType.TOUR_PACKAGE, tourPackageBasePrice: '2200.00', tourPackageDurationMinutes: 180 })).resolves.toMatchObject({ finalQuotedPrice: '2500.00', estimatedDurationMinutes: 180 });
  });

  it('keeps package surcharge separate from a new Custom Trip base price', async () => {
    const gateway = new AdminPricingQuoteGateway({ pricingConfiguration: { findMany: vi.fn().mockResolvedValue([{ id: 'config-id', baseRate: '2500.00', packageVehicleSurcharge: '300.00' }]) } } as never);
    await expect(gateway.quote({ ...input, bookingType: BookingType.TOUR_PACKAGE, tourPackageBasePrice: '2200.00' })).resolves.toMatchObject({ finalQuotedPrice: '2500.00', baseRateUsed: '300.00' });
  });

  it('does not silently retain fixed Custom Trip pricing for an unconfigured category', async () => {
    const gateway = new AdminPricingQuoteGateway({ pricingConfiguration: { findMany: vi.fn().mockResolvedValue([{ id: 'legacy', baseRate: '1250.00' }]) } } as never);
    await expect(gateway.quote(input)).rejects.toBeInstanceOf(ConflictException);
  });

  it('fails closed when no single configuration applies', async () => {
    const gateway = new AdminPricingQuoteGateway({ pricingConfiguration: { findMany: vi.fn().mockResolvedValue([]) } } as never);
    await expect(gateway.quote(input)).rejects.toBeInstanceOf(ConflictException);
  });
});
