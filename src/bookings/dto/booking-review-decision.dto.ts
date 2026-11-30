import { IsEnum, IsInt, IsOptional, Min } from 'class-validator';

export enum BookingReviewDecision {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

export class BookingReviewDecisionDto {
  @IsEnum(BookingReviewDecision) decision!: BookingReviewDecision;
  @IsOptional() @IsInt() @Min(1) offerVersion?: number;
}
