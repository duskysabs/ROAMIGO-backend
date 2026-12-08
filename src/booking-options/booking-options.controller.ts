import { Controller, Get } from '@nestjs/common';
import { BookingOptionsService } from './booking-options.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { advancePolicyContract, readAdvancePolicy } from './advance-policy.js';

@Controller('booking-options')
export class BookingOptionsController {
  constructor(private readonly bookingOptions: BookingOptionsService, private readonly prisma: PrismaService) {}
  @Get('vehicle-types') vehicleTypes() { return this.bookingOptions.vehicleTypes(); }
  @Get('advance-policy') async advancePolicy() { return advancePolicyContract(await readAdvancePolicy(this.prisma)); }
}
