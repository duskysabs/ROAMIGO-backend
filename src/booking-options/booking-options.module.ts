import { Module } from '@nestjs/common';
import { VehicleTypesModule } from '../vehicle-types/vehicle-types.module.js';
import { BookingOptionsController } from './booking-options.controller.js';
import { BookingOptionsService } from './booking-options.service.js';

@Module({ imports: [VehicleTypesModule], controllers: [BookingOptionsController], providers: [BookingOptionsService] })
export class BookingOptionsModule {}
