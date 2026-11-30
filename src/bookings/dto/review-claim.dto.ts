import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';

export class ReviewClaimDto {
  @IsInt() @Min(0) expectedVersion!: number;
}

export class ReleaseReviewClaimDto extends ReviewClaimDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @IsNotEmpty() @MaxLength(2000) reason!: string;
}
