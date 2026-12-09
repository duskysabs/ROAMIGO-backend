import { BadRequestException, Body, Controller, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { RequestPasswordRecoveryDto, ResetPasswordDto, VerifyPasswordRecoveryDto } from './dto/password-recovery.dto.js';
import { PasswordRecoveryRateLimitGuard } from './guards/password-recovery-rate-limit.guard.js';
import { PasswordRecoveryService } from './password-recovery.service.js';

@Controller('auth/password-recovery')
@UseGuards(PasswordRecoveryRateLimitGuard)
export class PasswordRecoveryController {
  constructor(private readonly recovery: PasswordRecoveryService) {}

  @Post('request')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  request(@Body() dto: RequestPasswordRecoveryDto) { return this.recovery.request(dto.email); }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verify(@Body() dto: VerifyPasswordRecoveryDto) {
    if (typeof dto.tokenHash === 'string' && dto.accessToken === undefined && dto.refreshToken === undefined) return this.recovery.verify(dto.tokenHash);
    if (dto.tokenHash === undefined && typeof dto.accessToken === 'string' && typeof dto.refreshToken === 'string') return this.recovery.verifySession(dto.accessToken, dto.refreshToken);
    throw new BadRequestException('Provide one recovery credential, not mixed credential types.');
  }

  @Post('reset')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  reset(@Body() dto: ResetPasswordDto) { return this.recovery.reset(dto.ticket, dto.password); }
}
