// The rectangle narrows provider search, but administrative metadata decides eligibility.
export const CEBU_SEARCH_FILTER = 'countrycode:ph|rect:123.25,9.35,124.65,11.6';
export const CEBU_SERVICE_AREA = 'CEBU_PH';

export function isCebuPlace(value: Record<string, unknown>): boolean {
  const name = (item: unknown) => typeof item === 'string' ? item.trim().toLowerCase() : '';
  if (name(value.country_code) !== 'ph' || typeof value.lat !== 'number' || typeof value.lon !== 'number' ||
      !Number.isFinite(value.lat) || !Number.isFinite(value.lon) ||
      value.lat < 9.35 || value.lat > 11.6 || value.lon < 123.25 || value.lon > 124.65) return false;
  const cebu = (item: unknown) => ['cebu', 'province of cebu'].includes(name(item));
  if (cebu(value.state) || cebu(value.county)) return true;
  // Independent cities can be assigned to the region rather than the province.
  return name(value.state) === 'central visayas' &&
    ['cebu city', 'cebu', 'mandaue', 'mandaue city', 'lapu-lapu', 'lapu-lapu city'].includes(name(value.city));
}
