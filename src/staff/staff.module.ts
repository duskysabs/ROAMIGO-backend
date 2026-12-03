import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StaffAdminController } from './staff-admin.controller.js';
import { StaffService } from './staff.service.js';
import { WorkspaceController } from './workspace.controller.js';
import { RecordsService } from './records.service.js';
import { RecordsController } from './records.controller.js';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [StaffAdminController, WorkspaceController, RecordsController],
  providers: [StaffService, RecordsService],
  exports: [StaffService],
})
export class StaffModule {}
