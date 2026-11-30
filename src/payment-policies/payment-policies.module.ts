import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PaymentPoliciesService } from './payment-policies.service.js';
import { PaymentPoliciesController } from './payment-policies.controller.js';

@Module({ imports: [AuthModule, PrismaModule], controllers: [PaymentPoliciesController], providers: [PaymentPoliciesService] })
export class PaymentPoliciesModule {}
