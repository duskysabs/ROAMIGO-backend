import { Injectable } from '@nestjs/common';
import { VehicleTypesReader } from '../vehicle-types/vehicle-types.reader.js';

@Injectable()
export class BookingOptionsService {
  constructor(private readonly vehicleTypesReader: VehicleTypesReader) {}

  // This explicit projection is the customer contract. Do not return vehicle
  // records, Driver details, or operational status through booking options.
  vehicleTypes() {
    return this.vehicleTypesReader.listForCustomers();
  }
}
