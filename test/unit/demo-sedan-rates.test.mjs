import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEDAN_BASE_RATE, sedanTariffFields, matchesSedanTariff, hasLegacySedanTariff } from '../../scripts/demo-sedan-rates.mjs';

const complete = Object.fromEntries(sedanTariffFields);
const legacy = Object.fromEntries(sedanTariffFields.map(([field]) => [field, null]));

test('Sedan demo rates are complete and keep the agreed base price', () => {
  assert.equal(SEDAN_BASE_RATE, '1500.00');
  assert.deepEqual(complete, {
    minimum_fare: '1500.00', included_distance_km: '40.00', included_minutes: 240,
    rate_per_km: '15.00', rate_per_hour: '150.00', package_vehicle_surcharge: '600.00',
  });
  assert.equal(matchesSedanTariff(complete), true);
  assert.equal(matchesSedanTariff(Object.fromEntries(sedanTariffFields.map(([field, value]) => [field, Number(value)]))), true);
  assert.equal(hasLegacySedanTariff(complete), false);
});

test('only an entirely empty old tariff is eligible for the legacy replacement', () => {
  assert.equal(hasLegacySedanTariff(legacy), true);
  assert.equal(matchesSedanTariff(legacy), false);
  for (const [field, value] of sedanTariffFields) {
    assert.equal(hasLegacySedanTariff({ ...legacy, [field]: value }), false);
    assert.equal(matchesSedanTariff({ ...complete, [field]: null }), false);
    assert.equal(matchesSedanTariff({ ...complete, [field]: undefined }), false);
    assert.equal(matchesSedanTariff({ ...complete, [field]: '' }), false);
    assert.equal(matchesSedanTariff({ ...complete, [field]: true }), false);
    assert.equal(matchesSedanTariff({ ...complete, [field]: Number(value) + 1 }), false);
  }
  for (const invalid of [undefined, null, {}, [], { ...legacy, minimum_fare: undefined }]) {
    assert.equal(hasLegacySedanTariff(invalid), false);
    assert.equal(matchesSedanTariff(invalid), false);
  }
});

test('an incomplete or operator-modified rate card is never silently accepted', () => {
  assert.equal(matchesSedanTariff({ ...complete, rate_per_km: 'NaN' }), false);
  assert.equal(matchesSedanTariff({ ...complete, minimum_fare: '0.00' }), false);
  assert.equal(hasLegacySedanTariff({ ...legacy, rate_per_hour: '150.00' }), false);
});
