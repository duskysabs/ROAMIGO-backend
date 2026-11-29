import type { VehicleTypeName } from '../generated/prisma/enums.js';

export type CustomerVehicleType = {
  id: string;
  name: VehicleTypeName;
  maximumPassengerCapacity: number;
};

export abstract class VehicleTypesReader {
  abstract findActiveForBooking(id: string): Promise<{ id: string } | null>;
  abstract listForCustomers(): Promise<CustomerVehicleType[]>;
}
