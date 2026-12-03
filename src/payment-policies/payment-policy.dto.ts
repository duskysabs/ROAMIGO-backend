import { Equals, IsIn, IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';

export class ActivatePaymentPolicyDto {
  @IsInt() @Min(0) @Max(30)
  daysBefore!: number;

  @ValidateIf((_object, value) => value !== null)
  @IsInt() @Min(0) @Max(1439)
  cutoffMinute!: number | null;

  @IsIn(['REJECT', 'GRACE', 'REVIEW'])
  lateBookingMode!: 'REJECT' | 'GRACE' | 'REVIEW';

  @IsInt() @Min(0) @Max(10080)
  graceMinutes!: number;

  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  expectedActiveId!: string | null;

  @Equals(true)
  confirmed!: boolean;
}
