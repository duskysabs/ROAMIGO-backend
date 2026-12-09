ALTER TABLE public.pricing_configuration
  ADD COLUMN minimum_fare DECIMAL(12,2),
  ADD COLUMN included_distance_km DECIMAL(12,2),
  ADD COLUMN included_minutes INTEGER,
  ADD COLUMN rate_per_km DECIMAL(12,2),
  ADD COLUMN rate_per_hour DECIMAL(12,2),
  ADD COLUMN package_vehicle_surcharge DECIMAL(12,2),
  ADD CONSTRAINT pricing_configuration_custom_tariff_check CHECK (
    num_nonnulls(minimum_fare, included_distance_km, included_minutes, rate_per_km, rate_per_hour) = 0
    OR (num_nonnulls(minimum_fare, included_distance_km, included_minutes, rate_per_km, rate_per_hour) = 5
      AND minimum_fare > 0 AND included_distance_km >= 0
      AND included_minutes BETWEEN 0 AND 1440 AND rate_per_km >= 0 AND rate_per_hour >= 0)
  ),
  ADD CONSTRAINT pricing_configuration_package_surcharge_check CHECK (package_vehicle_surcharge IS NULL OR package_vehicle_surcharge >= 0);

ALTER TABLE public.booking_quote
  ADD COLUMN pricing_model_version VARCHAR(100) NOT NULL DEFAULT 'admin-fixed-v1',
  ADD COLUMN base_rate_used DECIMAL(12,2),
  ADD COLUMN pricing_breakdown JSONB;

ALTER TABLE public.pricing_calculation ADD COLUMN pricing_breakdown JSONB;
