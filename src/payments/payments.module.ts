import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AssignmentsModule } from '../assignments/assignments.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { PaymongoService } from './paymongo.service.js';
import { PaymentDeadlinesService } from './payment-deadlines.service.js';

@Module({ imports: [AuthModule, PrismaModule, AssignmentsModule], controllers: [PaymentsController], providers: [PaymentsService, PaymongoService, PaymentDeadlinesService] })
export class PaymentsModule {}
