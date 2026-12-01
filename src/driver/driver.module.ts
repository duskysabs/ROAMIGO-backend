import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AssignmentsModule } from '../assignments/assignments.module.js';
import { DriverController, DriverResponseController, TripCompletionController } from './driver.controller.js';
import { DriverService } from './driver.service.js';
import { DriverTurnaroundController, StaffTurnaroundController } from './turnaround.controller.js';
import { TurnaroundService } from './turnaround.service.js';

@Module({ imports: [AuthModule, PrismaModule, AssignmentsModule], controllers: [DriverController, DriverResponseController, TripCompletionController, DriverTurnaroundController, StaffTurnaroundController], providers: [DriverService, TurnaroundService], exports: [DriverService] })
export class DriverModule {}
