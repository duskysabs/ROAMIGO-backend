import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PartnerService } from './partner.service.js';
import { PartnerKeyGuard, PartnerController, PartnerAdminController } from './partner.controller.js';

@Module({ imports: [PrismaModule, AuthModule], providers: [PartnerService, PartnerKeyGuard], controllers: [PartnerController, PartnerAdminController] })
export class PartnerModule {}
