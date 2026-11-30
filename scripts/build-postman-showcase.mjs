import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const postmanDir = path.join(root, 'documentation', 'postman');

const readJson = (file) =>
  JSON.parse(fs.readFileSync(path.join(postmanDir, file), 'utf8'));
const writeJson = (file, value) =>
  fs.writeFileSync(
    path.join(postmanDir, file),
    `${JSON.stringify(value, null, 2)}\n`,
    'utf8',
  );

const bearer = (variable) => ({
  type: 'bearer',
  bearer: [{ key: 'token', value: `{{${variable}}}`, type: 'string' }],
});

const scriptEvent = (listen, lines) => ({
  listen,
  script: { type: 'text/javascript', exec: lines },
});

const requestItem = ({
  name,
  method,
  url,
  token,
  body,
  tests,
  preRequest,
  description,
}) => {
  const request = { method, url: `{{baseUrl}}${url}` };
  if (token) request.auth = bearer(token);
  if (body !== undefined) {
    request.header = [{ key: 'Content-Type', value: 'application/json' }];
    request.body = {
      mode: 'raw',
      raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
    };
  }
  if (description) request.description = description;

  const events = [];
  if (preRequest) events.push(scriptEvent('prerequest', preRequest));
  if (tests) events.push(scriptEvent('test', tests));

  return { name, ...(events.length ? { event: events } : {}), request };
};

const statusAndJson = (name, statuses = [200]) => [
  'const data = pm.response.json();',
  `pm.test('${name}', function () {`,
  `  pm.expect(pm.response.code).to.be.oneOf(${JSON.stringify(statuses)});`,
  "  pm.expect(data).to.not.eql(undefined);",
  '});',
];

const findFolder = (collection, name) => {
  const folder = collection.item.find((item) => item.name === name);
  if (!folder) throw new Error(`Folder not found: ${name}`);
  return folder;
};

const upsertRequest = (folder, item, beforeName) => {
  const existingIndex = folder.item.findIndex((entry) => entry.name === item.name);
  if (existingIndex >= 0) {
    folder.item[existingIndex] = item;
    return;
  }
  const beforeIndex = beforeName
    ? folder.item.findIndex((entry) => entry.name === beforeName)
    : -1;
  if (beforeIndex >= 0) folder.item.splice(beforeIndex, 0, item);
  else folder.item.push(item);
};

function updateBookingCollection() {
  const file = 'ROAMIGO-booking-review.postman_collection.json';
  const collection = readJson(file);
  const auth = findFolder(collection, '01 - Authentication');
  upsertRequest(
    auth,
    requestItem({
      name: 'Verify Customer Session',
      method: 'GET',
      url: '/auth/me',
      token: 'customerToken',
      tests: [
        'const data = pm.response.json();',
        "pm.test('Saved customer token is valid', function () {",
        '  pm.response.to.have.status(200);',
        "  pm.expect(data.user).to.be.an('object');",
        '});',
      ],
    }),
  );

  const customerReview = findFolder(
    collection,
    '05 - Customer Reviews Staff Submission',
  );
  upsertRequest(
    customerReview,
    requestItem({
      name: 'List My Bookings',
      method: 'GET',
      url: '/bookings/me?limit=20',
      token: 'customerToken',
      tests: [
        'const data = pm.response.json();',
        "const bookingId = pm.environment.get('bookingId');",
        "pm.test('Customer booking list contains the showcase booking', function () {",
        '  pm.response.to.have.status(200);',
        "  pm.expect(data.items).to.be.an('array');",
        '  pm.expect(data.items.some((booking) => booking.id === bookingId)).to.eql(true);',
        '});',
      ],
    }),
    'Get Customer Booking with Outsourced Details',
  );

  writeJson(file, collection);
}

function updateFleetCollection() {
  const file = 'ROAMIGO-fleet-management.postman_collection.json';
  const collection = readJson(file);
  const onboarding = findFolder(collection, '02 Administrator onboarding');

  upsertRequest(
    onboarding,
    requestItem({
      name: 'Update Driver Details',
      method: 'PATCH',
      url: '/admin/fleet/drivers/{{fleetDriverId}}',
      token: 'staffToken',
      body: { licenseExpiry: '2036-12-31' },
      tests: [
        'const data = pm.response.json();',
        "pm.test('Driver details are updated', function () {",
        '  pm.response.to.have.status(200);',
        "  pm.expect(data.id).to.eql(pm.environment.get('fleetDriverId'));",
        "  pm.expect(data.licenseExpiry).to.include('2036-12-31');",
        '});',
      ],
    }),
    'Create Vehicle',
  );

  upsertRequest(
    onboarding,
    requestItem({
      name: 'Update Vehicle Details',
      method: 'PATCH',
      url: '/admin/fleet/vehicles/{{fleetVehicleId}}',
      token: 'staffToken',
      body: { color: 'Silver', vehicleModel: 'Fleet Showcase Vehicle' },
      tests: [
        'const data = pm.response.json();',
        "pm.test('Vehicle details are updated', function () {",
        '  pm.response.to.have.status(200);',
        "  pm.expect(data.id).to.eql(pm.environment.get('fleetVehicleId'));",
        "  pm.expect(data.color).to.eql('Silver');",
        '});',
      ],
    }),
    'Pair Driver and Vehicle',
  );

  const operational = findFolder(collection, '03 Make pair operational');
  upsertRequest(
    operational,
    requestItem({
      name: 'List Drivers with Search and Pagination',
      method: 'GET',
      url: '/staff/drivers?search={{fleetLicenseNumber}}&page=1&limit=20',
      token: 'staffToken',
      tests: [
        'const data = pm.response.json();',
        "const driverId = pm.environment.get('fleetDriverId');",
        "pm.test('Driver list contains the showcase driver', function () {",
        '  pm.response.to.have.status(200);',
        "  pm.expect(data.data).to.be.an('array');",
        '  pm.expect(data.data.some((driver) => driver.id === driverId)).to.eql(true);',
        '});',
      ],
    }),
    'Check Fleet Availability',
  );

  const testsByName = {
    'Set Driver Available': [
      'const data = pm.response.json();',
      "pm.test('Driver becomes available', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.driverStatus).to.eql('AVAILABLE');",
      '});',
    ],
    'Set Vehicle Available': [
      'const data = pm.response.json();',
      "pm.test('Vehicle becomes available', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.vehicleStatus).to.eql('AVAILABLE');",
      '});',
    ],
    'Get Vehicle Detail': [
      'const data = pm.response.json();',
      "pm.test('Vehicle detail is returned', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.id).to.eql(pm.environment.get('fleetVehicleId'));",
      '});',
    ],
    'Get Driver Detail': [
      'const data = pm.response.json();',
      "pm.test('Driver detail is returned', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.id).to.eql(pm.environment.get('fleetDriverId'));",
      '});',
    ],
    'List Vehicles with Search and Pagination': [
      'const data = pm.response.json();',
      "const vehicleId = pm.environment.get('fleetVehicleId');",
      "pm.test('Vehicle list contains the showcase vehicle', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.data).to.be.an('array');",
      '  pm.expect(data.data.some((vehicle) => vehicle.id === vehicleId)).to.eql(true);',
      '});',
    ],
    'Check Fleet Availability': [
      'const data = pm.response.json();',
      "pm.test('Fleet availability returns a normalized result', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.eligible).to.be.an('array');",
      "  pm.expect(data).to.have.property('exclusionReason');",
      '});',
    ],
  };

  for (const item of operational.item) {
    if (testsByName[item.name]) {
      item.event = (item.event ?? []).filter((event) => event.listen !== 'test');
      item.event.push(scriptEvent('test', testsByName[item.name]));
    }
  }

  const cleanup = findFolder(collection, '04 Cleanup');
  const cleanupTests = {
    'Deactivate Driver': [
      'const data = pm.response.json();',
      "pm.test('Driver is deactivated and unpaired', function () {",
      '  pm.response.to.have.status(201);',
      "  pm.expect(data.driverStatus).to.eql('INACTIVE');",
      '});',
    ],
    'Soft Delete Vehicle': [
      'const data = pm.response.json();',
      "pm.test('Vehicle is soft deleted', function () {",
      '  pm.response.to.have.status(200);',
      '  pm.expect(data.isDeleted).to.eql(true);',
      "  pm.expect(data.vehicleStatus).to.eql('INACTIVE');",
      '});',
    ],
  };
  for (const item of cleanup.item) {
    if (cleanupTests[item.name]) {
      item.event = (item.event ?? []).filter((event) => event.listen !== 'test');
      item.event.push(scriptEvent('test', cleanupTests[item.name]));
    }
  }

  writeJson(file, collection);
}

function updateStaffCollection() {
  const file = 'ROAMIGO-staff-administration.postman_collection.json';
  const collection = readJson(file);
  const onboarding = findFolder(collection, '02 - Onboard Staff');
  const createStaff = onboarding.item.find(
    (item) => item.name === 'Create active Staff profile',
  );
  if (!createStaff) throw new Error('Create active Staff profile request not found');
  const test = createStaff.event?.find((event) => event.listen === 'test');
  if (!test) throw new Error('Create active Staff profile test script not found');
  const assignment =
    "if (body.id) pm.environment.set('driverStaffId', body.id);";
  if (!test.script.exec.includes(assignment)) test.script.exec.push(assignment);
  writeJson(file, collection);
}

function buildCatalogCollection() {
  const customerLogin = requestItem({
    name: 'Login as Customer and Save Token',
    method: 'POST',
    url: '/auth/login',
    body: { email: '{{customerEmail}}', password: '{{customerPassword}}' },
    tests: [
      'const data = pm.response.json();',
      "pm.test('Customer login succeeds', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.accessToken).to.be.a('string').and.not.empty;",
      '});',
      "if (data.accessToken) pm.environment.set('customerToken', data.accessToken);",
    ],
  });

  const adminLogin = requestItem({
    name: 'Login as Administrator and Save Token',
    method: 'POST',
    url: '/auth/login',
    body: { email: '{{staffEmail}}', password: '{{staffPassword}}' },
    tests: [
      'const data = pm.response.json();',
      "pm.test('Administrator login succeeds', function () {",
      '  pm.response.to.have.status(200);',
      "  pm.expect(data.accessToken).to.be.a('string').and.not.empty;",
      '});',
      "if (data.accessToken) pm.environment.set('staffToken', data.accessToken);",
    ],
  });

  const collection = {
    info: {
      _postman_id: 'a4ec723a-3ce5-4ac9-97b6-cd87c282db68',
      name: 'ROAMIGO - Catalog, Configuration and Geo Showcase',
      description:
        'Showcase coverage for the root, profile, Tour Package, pricing configuration, location, and routing APIs. Customer and Administrator logins save bearer tokens automatically. Run folders in order. Geoapify must be enabled for folder 05.',
      schema:
        'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: [
      {
        name: '01 - Access and Saved Sessions',
        item: [
          requestItem({
            name: 'API Health',
            method: 'GET',
            url: '/',
            tests: [
              "pm.test('API is reachable', function () {",
              '  pm.response.to.have.status(200);',
              '});',
            ],
          }),
          customerLogin,
          adminLogin,
          requestItem({
            name: 'Get Current Customer',
            method: 'GET',
            url: '/auth/me',
            token: 'customerToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Saved customer token identifies the customer', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data.user).to.be.an('object');",
              '});',
            ],
          }),
        ],
      },
      {
        name: '02 - User Profiles',
        description:
          'The completion request intentionally demonstrates duplicate-profile protection for the existing showcase Customer account. A fresh token-only account returns 201 instead.',
        item: [
          requestItem({
            name: 'Complete Customer Profile or Verify Duplicate Protection',
            method: 'POST',
            url: '/user-profiles/me/complete',
            token: 'customerToken',
            body: {
              firstName: 'Showcase',
              lastName: 'Customer',
              phoneNumber: '+639171234567',
              homeAddress: 'ROAMIGO Showcase Address',
            },
            tests: [
              'const data = pm.response.json();',
              "pm.test('Profile completion endpoint enforces one profile per user', function () {",
              '  pm.expect(pm.response.code).to.be.oneOf([201, 409]);',
              '  if (pm.response.code === 201) {',
              "    pm.expect(data.role).to.eql('CUSTOMER');",
              '  } else {',
              "    pm.expect(data.message).to.eql('Profile already exists');",
              '  }',
              '});',
            ],
          }),
          requestItem({
            name: 'Update My Profile Without Changing Fields',
            method: 'PATCH',
            url: '/user-profiles/me',
            token: 'customerToken',
            body: {},
            tests: [
              'const data = pm.response.json();',
              "pm.test('Customer profile update endpoint responds', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data.userId).to.be.a('string');",
              '});',
            ],
          }),
          requestItem({
            name: 'List All User Profiles as Administrator',
            method: 'GET',
            url: '/user-profiles',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Administrator can list user profiles', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array');",
              '});',
            ],
          }),
          requestItem({
            name: 'Search Customers for Face-to-Face Booking',
            method: 'GET',
            url: '/staff/bookings/face-to-face/customers?q=Showcase',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Authorized operator can search booking customers', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array');",
              '});',
            ],
          }),
        ],
      },
      {
        name: '03 - Tour Package Lifecycle',
        item: [
          requestItem({
            name: 'Create Inactive Tour Package',
            method: 'POST',
            url: '/admin/tour-packages',
            token: 'staffToken',
            preRequest: [
              "pm.environment.set('showcasePackageName', `Postman Showcase ${Date.now()}`);",
            ],
            body: `{
  "packageName": "{{showcasePackageName}}",
  "description": "Created by the complete API showcase collection",
  "basePrice": 4500,
  "estimatedDurationMinutes": 240,
  "stops": [
    { "stopType": "PICKUP", "locationName": "ROAMIGO Office", "activity": "Meet and depart", "formattedAddress": "Manila, Philippines", "latitude": 14.5995, "longitude": 120.9842, "defaultStopMinutes": 15 },
    { "stopType": "DROPOFF", "locationName": "Showcase Destination", "activity": "Tour complete", "formattedAddress": "Quezon City, Philippines", "latitude": 14.676, "longitude": 121.0437, "defaultStopMinutes": 0 }
  ]
}`,
            tests: [
              'const data = pm.response.json();',
              "pm.test('Tour Package starts inactive', function () {",
              '  pm.response.to.have.status(201);',
              "  pm.expect(data.packageStatus).to.eql('INACTIVE');",
              "  pm.expect(data.stops).to.have.length(2);",
              '});',
              "if (data.id) pm.environment.set('showcaseTourPackageId', data.id);",
            ],
          }),
          requestItem({
            name: 'Update Tour Package',
            method: 'PATCH',
            url: '/admin/tour-packages/{{showcaseTourPackageId}}',
            token: 'staffToken',
            body: {
              description: 'Updated during the ROAMIGO API showcase',
              estimatedDurationMinutes: 255,
            },
            tests: [
              'const data = pm.response.json();',
              "pm.test('Tour Package is updated', function () {",
              '  pm.response.to.have.status(200);',
              '  pm.expect(data.estimatedDurationMinutes).to.eql(255);',
              '});',
            ],
          }),
          requestItem({
            name: 'Replace Tour Package Stops',
            method: 'PUT',
            url: '/admin/tour-packages/{{showcaseTourPackageId}}/stops',
            token: 'staffToken',
            body: {
              stops: [
                {
                  stopType: 'PICKUP',
                  locationName: 'ROAMIGO Office',
                  activity: 'Meet and depart',
                  formattedAddress: 'Manila, Philippines',
                  latitude: 14.5995,
                  longitude: 120.9842,
                  defaultStopMinutes: 10,
                },
                {
                  stopType: 'DROPOFF',
                  locationName: 'Showcase Destination',
                  activity: 'Tour complete',
                  formattedAddress: 'Makati, Philippines',
                  latitude: 14.5547,
                  longitude: 121.0244,
                  defaultStopMinutes: 0,
                },
              ],
            },
            tests: [
              'const data = pm.response.json();',
              "pm.test('Tour Package stops are replaced atomically', function () {",
              '  pm.response.to.have.status(200);',
              '  pm.expect(data.stops).to.have.length(2);',
              '  pm.expect(data.stops[0].sequenceNumber).to.eql(1);',
              '});',
            ],
          }),
          requestItem({
            name: 'Activate Tour Package',
            method: 'POST',
            url: '/admin/tour-packages/{{showcaseTourPackageId}}/activate',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Tour Package is activated', function () {",
              '  pm.response.to.have.status(201);',
              "  pm.expect(data.packageStatus).to.eql('ACTIVE');",
              '});',
            ],
          }),
          requestItem({
            name: 'List Tour Packages for Staff',
            method: 'GET',
            url: '/staff/tour-packages',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "const id = pm.environment.get('showcaseTourPackageId');",
              "pm.test('Staff catalog contains the showcase package', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array');",
              '  pm.expect(data.some((item) => item.id === id)).to.eql(true);',
              '});',
            ],
          }),
          requestItem({
            name: 'List Active Tour Packages Publicly',
            method: 'GET',
            url: '/tour-packages',
            tests: [
              'const data = pm.response.json();',
              "const id = pm.environment.get('showcaseTourPackageId');",
              "pm.test('Public catalog contains the active showcase package', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array');",
              '  pm.expect(data.some((item) => item.id === id)).to.eql(true);',
              '});',
            ],
          }),
          requestItem({
            name: 'Get Active Tour Package Publicly',
            method: 'GET',
            url: '/tour-packages/{{showcaseTourPackageId}}',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Public Tour Package detail is returned', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data.id).to.eql(pm.environment.get('showcaseTourPackageId'));",
              "  pm.expect(data).to.not.have.property('createdByAdminId');",
              '});',
            ],
          }),
          requestItem({
            name: 'Deactivate Tour Package',
            method: 'POST',
            url: '/admin/tour-packages/{{showcaseTourPackageId}}/deactivate',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Tour Package is deactivated after the demo', function () {",
              '  pm.response.to.have.status(201);',
              "  pm.expect(data.packageStatus).to.eql('INACTIVE');",
              '});',
            ],
          }),
        ],
      },
      {
        name: '04 - Pricing Configuration Lifecycle',
        description:
          'The historical one-day effective window avoids overlapping current or future demo pricing. The configuration is deactivated at the end.',
        item: [
          requestItem({
            name: 'Discover Vehicle Type for Pricing',
            method: 'GET',
            url: '/booking-options/vehicle-types',
            tests: [
              'const data = pm.response.json();',
              "pm.test('A vehicle type is available for pricing', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array').that.is.not.empty;",
              '});',
              "if (data.length) pm.environment.set('vehicleTypeId', data[0].id);",
            ],
          }),
          requestItem({
            name: 'Create Inactive Pricing Configuration',
            method: 'POST',
            url: '/admin/pricing-configurations',
            token: 'staffToken',
            body: {
              vehicleTypeId: '{{vehicleTypeId}}',
              baseRate: 5000,
              minAdjustmentPct: 0,
              maxAdjustmentPct: 25,
              effectiveFrom: '{{showcasePricingStart}}',
              effectiveUntil: '{{showcasePricingEnd}}',
            },
            tests: [
              'const data = pm.response.json();',
              "pm.test('Pricing configuration starts inactive', function () {",
              '  pm.response.to.have.status(201);',
              '  pm.expect(data.isActive).to.eql(false);',
              '});',
              "if (data.id) pm.environment.set('showcasePricingConfigurationId', data.id);",
            ],
          }),
          requestItem({
            name: 'Activate Pricing Configuration',
            method: 'POST',
            url: '/admin/pricing-configurations/{{showcasePricingConfigurationId}}/activate',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Pricing configuration is activated', function () {",
              '  pm.response.to.have.status(201);',
              '  pm.expect(data.isActive).to.eql(true);',
              '});',
            ],
          }),
          requestItem({
            name: 'List Pricing Configurations',
            method: 'GET',
            url: '/admin/pricing-configurations',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "const id = pm.environment.get('showcasePricingConfigurationId');",
              "pm.test('Pricing list contains the showcase configuration', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array');",
              '  pm.expect(data.some((item) => item.id === id)).to.eql(true);',
              '});',
            ],
          }),
          requestItem({
            name: 'Replay Atomic Pricing Configuration Switch',
            method: 'POST',
            url: '/admin/pricing-configurations/{{showcasePricingConfigurationId}}/switch',
            token: 'staffToken',
            body: {
              expectedActiveIds: ['{{showcasePricingConfigurationId}}'],
            },
            tests: [
              'const data = pm.response.json();',
              "pm.test('Pricing switch replay keeps the selected configuration active', function () {",
              '  pm.response.to.have.status(201);',
              "  pm.expect(data.id).to.eql(pm.environment.get('showcasePricingConfigurationId'));",
              '  pm.expect(data.isActive).to.eql(true);',
              '});',
            ],
          }),
          requestItem({
            name: 'Deactivate Pricing Configuration',
            method: 'POST',
            url: '/admin/pricing-configurations/{{showcasePricingConfigurationId}}/deactivate',
            token: 'staffToken',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Pricing configuration is deactivated after the demo', function () {",
              '  pm.response.to.have.status(201);',
              '  pm.expect(data.isActive).to.eql(false);',
              '});',
            ],
          }),
        ],
      },
      {
        name: '05 - Location and Routing Provider',
        description:
          'Requires GEOAPIFY_ENABLED=true and a valid GEOAPIFY_API_KEY on the backend.',
        item: [
          requestItem({
            name: 'Autocomplete Locations and Save Place IDs',
            method: 'GET',
            url: '/locations/autocomplete?text={{showcaseLocationQuery}}',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Location suggestions are returned', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data).to.be.an('array').with.lengthOf.at.least(2);",
              '});',
              "if (data[0]) pm.environment.set('showcasePlaceId1', data[0].placeId);",
              "if (data[1]) pm.environment.set('showcasePlaceId2', data[1].placeId);",
            ],
          }),
          requestItem({
            name: 'Resolve Saved Place',
            method: 'GET',
            url: '/locations/{{showcasePlaceId1}}',
            tests: [
              'const data = pm.response.json();',
              "pm.test('Saved place resolves to normalized location data', function () {",
              '  pm.response.to.have.status(200);',
              "  pm.expect(data.placeId).to.eql(pm.environment.get('showcasePlaceId1'));",
              "  pm.expect(data.latitude).to.be.a('number');",
              "  pm.expect(data.longitude).to.be.a('number');",
              '});',
            ],
          }),
          requestItem({
            name: 'Preview Route Between Saved Places',
            method: 'POST',
            url: '/routes/preview',
            body: {
              placeIds: ['{{showcasePlaceId1}}', '{{showcasePlaceId2}}'],
            },
            tests: [
              'const data = pm.response.json();',
              "pm.test('Route preview returns provider-owned metrics', function () {",
              '  pm.response.to.have.status(201);',
              "  pm.expect(data.provider).to.eql('geoapify');",
              '  pm.expect(data.stops).to.have.length(2);',
              "  pm.expect(data.totalDistanceKm).to.be.a('string');",
              '});',
            ],
          }),
        ],
      },
    ],
  };

  writeJson(
    'ROAMIGO-catalog-configuration-showcase.postman_collection.json',
    collection,
  );
}

function updateEnvironment() {
  const file = 'ROAMIGO-local.postman_environment.json';
  const environment = readJson(file);
  const additions = [
    ['showcasePackageName', '', 'default'],
    ['showcaseTourPackageId', '', 'default'],
    ['showcasePricingConfigurationId', '', 'default'],
    ['showcasePricingStart', '1900-01-01T00:00:00.000Z', 'default'],
    ['showcasePricingEnd', '1900-01-02T00:00:00.000Z', 'default'],
    ['showcaseLocationQuery', 'Manila tourist attractions', 'default'],
    ['showcasePlaceId1', '', 'default'],
    ['showcasePlaceId2', '', 'default'],
  ];
  for (const [key, value, type] of additions) {
    const existing = environment.values.find((entry) => entry.key === key);
    if (existing) Object.assign(existing, { value, type, enabled: true });
    else environment.values.push({ key, value, type, enabled: true });
  }
  writeJson(file, environment);
}

updateBookingCollection();
updateFleetCollection();
updateStaffCollection();
buildCatalogCollection();
updateEnvironment();

console.log('Postman showcase collections and environment updated.');
