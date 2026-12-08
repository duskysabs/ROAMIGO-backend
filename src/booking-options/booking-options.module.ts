import { Module } from '@nestjs/common';
import { VehicleTypesModule } from '../vehicle-types/vehicle-types.module.js';
import { BookingOptionsController } from './booking-options.controller.js';
import { BookingOptionsService } from './booking-options.service.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AdvancePolicyController } from './advance-policy.controller.js';

@Module({ imports: [VehicleTypesModule, PrismaModule, AuthModule], controllers: [BookingOptionsController, AdvancePolicyController], providers: [BookingOptionsService] })
export class BookingOptionsModule {}
