import {
  IsNotEmpty,
  IsInt,
  IsNumber,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class RecordOutsourcedDetailsDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(2000) customerTerms!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(150) vehicleModel!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(30) plateNumber!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(150) vehicleProvider!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(150) driverName!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100) driverContact!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) agreedCost!: number;
}
