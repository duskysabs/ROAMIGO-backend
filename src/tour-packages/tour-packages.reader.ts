import type { StopType } from '../generated/prisma/enums.js';

export type BookingPackageSnapshot = {
  basePrice: string;
  estimatedDurationMinutes: number;
  stops: Array<{
    stopType: StopType;
    locationName: string;
    formattedAddress: string;
    latitude: number;
    longitude: number;
    activity: string;
    plannedStopMinutes: number;
  }>;
};

export abstract class TourPackagesReader {
  abstract findActiveForBooking(id: string): Promise<BookingPackageSnapshot | null>;
}
