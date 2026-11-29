import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { VehicleTypesController } from './vehicle-types.controller.js';
import { VehicleTypesService } from './vehicle-types.service.js';
import { VehicleTypesReader } from './vehicle-types.reader.js';

@Module({ imports: [AuthModule, PrismaModule], controllers: [VehicleTypesController], providers: [VehicleTypesService, { provide: VehicleTypesReader, useExisting: VehicleTypesService }], exports: [VehicleTypesReader] })
export class VehicleTypesModule {}
