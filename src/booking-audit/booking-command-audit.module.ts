import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from '../prisma/prisma.module.js';
import { BookingCommandAuditService } from './booking-command-audit.service.js';
import { BookingCommandAuditInterceptor } from './booking-command-audit.interceptor.js';

@Module({
  imports: [PrismaModule],
  providers: [BookingCommandAuditService, { provide: APP_INTERCEPTOR, useClass: BookingCommandAuditInterceptor }],
  exports: [BookingCommandAuditService],
})
export class BookingCommandAuditModule {}
