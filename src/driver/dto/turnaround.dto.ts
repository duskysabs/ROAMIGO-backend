import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export enum TurnaroundItem {
  CLEANING = 'CLEANING',
  INSPECTION = 'INSPECTION',
  REFUELING = 'REFUELING',
}

export class TurnaroundReasonDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ReportTurnaroundIssueDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  description!: string;
}
