import { IsDateString, IsInt, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class CreatePricingConfigurationDto {
  @IsUUID() vehicleTypeId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9999999999.99) baseRate!: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(9999999999.99) minimumFare?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9999999999.99) includedDistanceKm?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) includedMinutes?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9999999999.99) ratePerKm?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9999999999.99) ratePerHour?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9999999999.99) packageVehicleSurcharge?: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) minAdjustmentPct!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) maxAdjustmentPct!: number;
  @IsDateString() effectiveFrom!: string;
  @IsOptional() @IsDateString() effectiveUntil?: string;
}
