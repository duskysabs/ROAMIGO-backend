import { Module } from '@nestjs/common';
import { PartnerModule } from './partner/partner.module.js';
import { PaymentPoliciesModule } from './payment-policies/payment-policies.module.js';
// import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { SupabaseModule } from './supabase/supabase.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { UserProfilesModule } from './user-profiles/user-profiles.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { TourPackagesModule } from './tour-packages/tour-packages.module.js';
import { FleetModule } from './fleet/fleet.module.js';
import { BookingOptionsModule } from './booking-options/booking-options.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { RoutingModule } from './routing/routing.module.js';
import { StaffModule } from './staff/staff.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { DriverModule } from './driver/driver.module.js';
import { VehicleTypesModule } from './vehicle-types/vehicle-types.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { BookingCommandAuditModule } from './booking-audit/booking-command-audit.module.js';
import { HealthModule } from './health/health.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';

// export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com

    // ObserveModule.forRoot({
    //   appKey: 'YOUR_APP_KEY',
    //   appSecret: 'YOUR_APP_SECRET',        COMMENTING OUT TEMPORARILY DON'T TOUCH ITS A MONITORING TOOL FOR BACKEND
    //   serviceId: 'roamigo-backend',
    // }),

    AuthModule,
    PartnerModule,
    PaymentPoliciesModule,
    SupabaseModule,
    PrismaModule,
    UserProfilesModule,
    BookingsModule,
    TourPackagesModule,
    FleetModule,
    BookingOptionsModule,
    LocationsModule,
    RoutingModule,
    StaffModule,
    PaymentsModule,
    DriverModule,
    VehicleTypesModule,
    NotificationsModule,
    BookingCommandAuditModule,
    HealthModule,
    DashboardModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
