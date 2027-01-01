import { ConflictException, Injectable } from '@nestjs/common';
import { BookingType, type StopType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { calculateCustomTripTariff, type CustomTripBreakdown } from './custom-trip-tariff.js';

export type PricingQuoteInput = {
  bookingType: BookingType;
  vehicleTypeId: string;
  startDatetime: Date;
  endDatetime: Date;
  passengerCount: number;
  stops: Array<{ stopType: StopType; latitude: number; longitude: number; plannedStopMinutes?: number }>;
  tourPackageBasePrice?: string;
  tourPackageDurationMinutes?: number;
  routeDistanceKm?: string;
  routeDurationMinutes?: number;
};

export type PricingQuote = {
  totalDistanceKm: string;
  estimatedDurationMinutes: number;
  finalQuotedPrice: string;
  pricingConfigurationId: string;
  baseRateUsed: string;
  adjustmentPercentage: string;
  modelVersion: string;
  pricingBreakdown?: CustomTripBreakdown;
};

export abstract class PricingQuoteGateway {
  /** Contract implemented by the separate pricing-service repository. */
  abstract quote(input: PricingQuoteInput): Promise<PricingQuote>;
}

@Injectable()
export class AdminPricingQuoteGateway extends PricingQuoteGateway {
  constructor(private readonly prisma: PrismaService) { super(); }

  async quote(input: PricingQuoteInput): Promise<PricingQuote> {
    const now = new Date();
    const configurations = await this.prisma.pricingConfiguration.findMany({ where: { vehicleTypeId: input.vehicleTypeId, isActive: true, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] } });
    if (configurations.length !== 1) throw new ConflictException('No single active pricing configuration applies to this vehicle type');
    const configuration = configurations[0];
    if (input.bookingType === BookingType.CUSTOM_TRIP) {
      const pricingBreakdown = calculateCustomTripTariff(configuration, {
        vehicleTypeId: input.vehicleTypeId, distanceKm: input.routeDistanceKm ?? '',
        drivingMinutes: input.routeDurationMinutes ?? NaN,
        startDatetime: input.startDatetime, endDatetime: input.endDatetime,
        plannedStopMinutes: input.stops.reduce((minutes, stop) => minutes + (stop.plannedStopMinutes ?? 0), 0),
      });
      return {
        totalDistanceKm: pricingBreakdown.distanceKm, estimatedDurationMinutes: input.routeDurationMinutes!,
        finalQuotedPrice: pricingBreakdown.total, pricingConfigurationId: configuration.id,
        baseRateUsed: pricingBreakdown.basePrice, adjustmentPercentage: '0.00',
        modelVersion: pricingBreakdown.modelVersion, pricingBreakdown,
      };
    }
    const baseRate = new Prisma.Decimal(configuration.packageVehicleSurcharge ?? configuration.baseRate);
    const packagePrice = new Prisma.Decimal(input.tourPackageBasePrice ?? 'NaN');
    if (!baseRate.isFinite() || baseRate.isNegative() || !packagePrice.isFinite() || packagePrice.isNegative()) throw new ConflictException('Package pricing is unavailable. Contact Staff.');
    const finalPrice = packagePrice.plus(baseRate);
    if (finalPrice.greaterThan('9999999999.99')) throw new ConflictException('Package pricing exceeds the supported amount. Contact Staff.');
    const duration = input.routeDurationMinutes ?? input.tourPackageDurationMinutes ?? Math.round((input.endDatetime.getTime() - input.startDatetime.getTime()) / 60000);
    return { totalDistanceKm: input.routeDistanceKm ?? '0.00', estimatedDurationMinutes: duration, finalQuotedPrice: finalPrice.toFixed(2), pricingConfigurationId: configuration.id, baseRateUsed: baseRate.toFixed(2), adjustmentPercentage: '0.00', modelVersion: 'admin-fixed-v1' };
  }
}
