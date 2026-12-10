export const SEDAN_BASE_RATE = '1500.00';
export const sedanTariffFields = Object.freeze([
  ['minimum_fare', '1500.00'],
  ['included_distance_km', '40.00'],
  ['included_minutes', 240],
  ['rate_per_km', '15.00'],
  ['rate_per_hour', '150.00'],
  ['package_vehicle_surcharge', '600.00'],
].map(field => Object.freeze(field)));

export function matchesSedanTariff(row) {
  return row !== null && typeof row === 'object' && sedanTariffFields.every(([field, expected]) => {
    const value = row[field];
    return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
      Number.isFinite(Number(value)) && Number(value) === Number(expected);
  });
}

export function hasLegacySedanTariff(row) {
  return row !== null && typeof row === 'object' && sedanTariffFields.every(([field]) => row[field] === null);
}
