import { describe, expect, it, vi } from 'vitest';
vi.mock('../../src/booking-options/advance-policy.js', () => ({ assertAdvanceNotice: vi.fn() }));
import { Test } from '@nestjs/testing';
import { BookingType, PackageStatus, StopType } from '../../src/generated/prisma/enums.js';
import { TourPackagesService } from '../../src/tour-packages/tour-packages.service.js';
import { TourPackagesReader } from '../../src/tour-packages/tour-packages.reader.js';
import { VehicleTypesService } from '../../src/vehicle-types/vehicle-types.service.js';
import { VehicleTypesReader } from '../../src/vehicle-types/vehicle-types.reader.js';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { BookingOptionsService } from '../../src/booking-options/booking-options.service.js';
import { BookingsModule } from '../../src/bookings/bookings.module.js';
import { BookingOptionsModule } from '../../src/booking-options/booking-options.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { SupabaseService } from '../../src/supabase/supabase.service.js';
import { GeoapifyClient } from '../../src/geoapify/geoapify.client.js';

describe('Booking catalog boundaries', () => {
  it('filters unavailable categories without exposing fleet records to Booking', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const reader = new VehicleTypesService({ vehicleType: { findFirst } } as never);
    expect(await reader.findActiveForBooking('inactive')).toBeNull();
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 'inactive', isActive: true }, select: { id: true } });
  });

  it('returns ordered package snapshots with transport-safe prices and coordinates', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      basePrice: { toString: () => '2500.00' }, estimatedDurationMinutes: 180,
      createdByAdminId: 'internal-only',
      stops: [{ stopType: StopType.PICKUP, locationName: 'Synthetic pickup', formattedAddress: 'Synthetic address',
        latitude: { valueOf: () => '10.300001' }, longitude: { valueOf: () => '123.900001' },
        activity: 'Meet', defaultStopMinutes: 15, internalField: 'not exported' }],
    });
    const reader = new TourPackagesService({ tourPackage: { findFirst } } as never);
    expect(await reader.findActiveForBooking('package')).toEqual({
      basePrice: '2500.00', estimatedDurationMinutes: 180,
      stops: [{ stopType: StopType.PICKUP, locationName: 'Synthetic pickup', formattedAddress: 'Synthetic address',
        latitude: 10.300001, longitude: 123.900001, activity: 'Meet', plannedStopMinutes: 15 }],
    });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'package', packageStatus: PackageStatus.ACTIVE },
      select: expect.objectContaining({ stops: expect.objectContaining({ orderBy: { sequenceNumber: 'asc' } }) }),
    }));
    findFirst.mockResolvedValue(null);
    expect(await reader.findActiveForBooking('inactive')).toBeNull();
  });

  it('rejects an incomplete package before pricing through injected read-only contracts', async () => {
    const pricing = { quote: vi.fn() };
    const packages = { findActiveForBooking: vi.fn().mockResolvedValue({ basePrice: '2500', estimatedDurationMinutes: 180, stops: [] }) };
    const service = new BookingsService({} as never, pricing as never, {} as never,
      { findActiveForBooking: async () => ({ id: 'van' }) } as never, packages);
    await expect(service.issueQuote('customer', {
      bookingType: BookingType.TOUR_PACKAGE, vehicleTypeId: 'van', tourPackageId: 'package',
      startDatetime: '2099-01-01T08:00:00Z', endDatetime: '2099-01-01T11:00:00Z', passengerCount: 1,
    })).rejects.toThrow('Selected tour package has no complete route');
    expect(packages.findActiveForBooking).toHaveBeenCalledWith('package');
    expect(pricing.quote).not.toHaveBeenCalled();
  });

  it('resolves Booking and customer options against the catalog module exports', async () => {
    const module = await Test.createTestingModule({ imports: [BookingsModule, BookingOptionsModule] })
      .overrideProvider(PrismaService).useValue({})
      .overrideProvider(SupabaseService).useValue({})
      .overrideProvider(GeoapifyClient).useValue({})
      .compile();
    try {
      expect(module.get(BookingsService)).toBeInstanceOf(BookingsService);
      const types = module.get(VehicleTypesReader);
      expect(types).toBeInstanceOf(VehicleTypesService);
      expect(module.get(TourPackagesReader)).toBeInstanceOf(TourPackagesService);
      const options = [{ id: 'van', name: 'VAN', maximumPassengerCapacity: 8 }];
      const list = vi.spyOn(types, 'listForCustomers').mockResolvedValue(options as never);
      expect(await module.get(BookingOptionsService).vehicleTypes()).toEqual(options);
      expect(list).toHaveBeenCalledOnce();
    } finally { await module.close(); }
  });
});
