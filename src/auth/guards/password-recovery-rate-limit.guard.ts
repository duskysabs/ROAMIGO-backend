import { type ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { LoginRateLimitGuard } from './login-rate-limit.guard.js';

@Injectable()
export class PasswordRecoveryRateLimitGuard extends LoginRateLimitGuard {
  override canActivate(context: ExecutionContext): boolean {
    try { return super.canActivate(context); }
    catch (error) {
      if (error instanceof HttpException && error.getStatus() === 429) {
        throw new HttpException('Too many password recovery attempts. Please wait a minute.', 429);
      }
      throw error;
    }
  }
}
