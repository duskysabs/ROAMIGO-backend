import { forwardRef, Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module.js';
import { SupabaseAuthGuard } from './guards/supabase-auth.guard.js';
import { LoginRateLimitGuard } from './guards/login-rate-limit.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UserProfilesModule } from '../user-profiles/user-profiles.module.js';
import { SupabaseTokenGuard } from './guards/supabase-token-guard.js';
import { PasswordRecoveryController } from './password-recovery.controller.js';
import { PasswordRecoveryService } from './password-recovery.service.js';
import { PasswordRecoveryRateLimitGuard } from './guards/password-recovery-rate-limit.guard.js';

@Module({
  imports: [SupabaseModule, forwardRef(() => UserProfilesModule)],
  controllers: [AuthController, PasswordRecoveryController],
  providers: [AuthService, SupabaseAuthGuard, LoginRateLimitGuard, SupabaseTokenGuard, PasswordRecoveryService, PasswordRecoveryRateLimitGuard],
  exports: [AuthService, SupabaseAuthGuard, SupabaseTokenGuard],
})
export class AuthModule {}
