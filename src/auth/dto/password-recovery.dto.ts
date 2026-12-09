import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

export class RequestPasswordRecoveryDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class VerifyPasswordRecoveryDto {
  @ValidateIf(dto => dto.tokenHash !== undefined || dto.accessToken === undefined)
  @IsString()
  @MinLength(20)
  @MaxLength(1024)
  @Matches(/^[A-Za-z0-9_-]+$/)
  tokenHash?: string;

  @ValidateIf(dto => dto.accessToken !== undefined || dto.tokenHash === undefined)
  @IsString()
  @MaxLength(8192)
  @Matches(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  accessToken?: string;

  @ValidateIf(dto => dto.refreshToken !== undefined || dto.tokenHash === undefined)
  @IsString()
  @MinLength(8)
  @MaxLength(1024)
  @Matches(/^[A-Za-z0-9_-]+$/)
  refreshToken?: string;
}

export class ResetPasswordDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  ticket!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}
