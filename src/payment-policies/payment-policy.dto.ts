import { Equals, IsBoolean, IsIn, IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';

export class ActivatePaymentPolicyDto {
  @IsInt() @Min(0) @Max(30)
  daysBefore!: number;

  @IsInt() @Min(0) @Max(1439)
  cutoffMinute!: number;

  @IsIn(['REJECT', 'GRACE'])
  lateBookingMode!: 'REJECT' | 'GRACE';

  @IsInt() @Min(0) @Max(10080)
  graceMinutes!: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  automaticCancellationEnabled?: boolean;

  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  expectedActiveId!: string | null;

  @Equals(true)
  confirmed!: boolean;
}
