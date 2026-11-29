import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { TourPackagesModule } from '../tour-packages/tour-packages.module.js';
import { VehicleTypesModule } from '../vehicle-types/vehicle-types.module.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { BookingReviewsController } from './booking-reviews.controller.js';
import { BookingReviewsService } from './booking-reviews.service.js';
import { FaceToFaceBookingsController } from './face-to-face-bookings.controller.js';
import { UnpaidCancellationsService } from './unpaid-cancellations.service.js';

@Module({
  imports: [AuthModule, PrismaModule, PricingModule, RoutingModule, TourPackagesModule, VehicleTypesModule],
  controllers: [BookingsController, BookingReviewsController, FaceToFaceBookingsController],
  providers: [BookingsService, BookingReviewsService, UnpaidCancellationsService],
  exports: [BookingsService, BookingReviewsService],
})
export class BookingsModule {}
