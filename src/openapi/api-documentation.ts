import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject, type OperationObject } from '@nestjs/swagger';
import { apiReference } from '@scalar/nestjs-api-reference';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const;

const PUBLIC_OPERATIONS = new Set([
  'GET /',
  'POST /auth/signup',
  'POST /auth/login',
  'POST /auth/password-recovery/request',
  'POST /auth/password-recovery/verify',
  'POST /auth/password-recovery/reset',
  'GET /booking-options/vehicle-types',
  'GET /booking-options/advance-policy',
  'GET /tour-packages',
  'GET /tour-packages/{tourPackageId}',
  'GET /locations/autocomplete',
  'GET /locations/{placeId}',
  'POST /routes/preview',
  'POST /webhooks/paymongo/test',
  'GET /health/live',
  'GET /health/ready',
]);

const TAGS: Record<string, { name: string; description: string }> = {
  AppController: { name: 'Service', description: 'Basic service and welcome endpoints.' },
  AuthController: { name: 'Authentication', description: 'Customer signup, login and authenticated identity.' },
  PasswordRecoveryController: { name: 'Authentication', description: 'Rate-limited email recovery and one-use password reset sessions.' },
  UserProfilesController: { name: 'User Profiles', description: 'Authenticated profile completion, updates and authorized profile reads.' },
  PaymentPoliciesController: { name: 'Payment Policies', description: 'Administrator-managed, versioned payment deadlines.' },
  AdvancePolicyController: { name: 'Booking Notice Policy', description: 'Administrator-managed calendar-day notice for online bookings, independent of payment deadlines.' },
  BookingsController: { name: 'Bookings', description: 'Customer quotes, submissions, owned reads, cancellation and review decisions.' },
  BookingReviewsController: { name: 'Booking Review', description: 'Staff review queue, claim coordination, outsourcing offers and resolution.' },
  FaceToFaceBookingsController: { name: 'Face-to-Face Bookings', description: 'Staff-operated customer search, quotation and booking submission.' },
  PricingConfigurationsController: { name: 'Pricing', description: 'Administrator pricing configuration, history and controlled activation.' },
  RoutingController: { name: 'Routing', description: 'Geoapify-backed route preview using resolved locations.' },
  LocationsController: { name: 'Locations', description: 'Location autocomplete and authoritative place resolution.' },
  TourPackagesController: { name: 'Tour Packages', description: 'Public catalog and Staff/Administrator package management.' },
  VehicleTypesController: { name: 'Vehicle Types', description: 'Administrator-managed vehicle-type catalog.' },
  FleetController: { name: 'Fleet Operations', description: 'Staff vehicle, Driver, designated-pair and availability operations.' },
  FleetAdminController: { name: 'Fleet Administration', description: 'Administrator vehicle and Driver lifecycle management.' },
  BookingOptionsController: { name: 'Booking Options', description: 'Public active options used to construct bookings.' },
  StaffAdminController: { name: 'Staff Administration', description: 'Administrator Staff provisioning and employment lifecycle.' },
  PaymentsController: { name: 'Payments', description: 'Manual and PayMongo payment initiation, review, support and customer reads.' },
  AssignmentsController: { name: 'Assignments', description: 'Staff assignment-request queue and controlled allocation retry.' },
  DriverController: { name: 'Driver Trips', description: 'Driver-owned assignments, navigation and legal trip actions.' },
  DriverResponseController: { name: 'Driver Recovery', description: 'Authorized processing of expired Driver responses.' },
  TripCompletionController: { name: 'Trip Completion', description: 'Authorized read access to immutable completion evidence.' },
  DriverTurnaroundController: { name: 'Fleet Turnaround', description: 'Driver cleaning, inspection, refueling and issue reporting.' },
  StaffTurnaroundController: { name: 'Fleet Turnaround', description: 'Staff turnaround queue, issue resolution and resource release.' },
  NotificationsController: { name: 'Notifications', description: 'Recipient-owned notification inbox and read state.' },
  HealthController: { name: 'Health', description: 'Public process liveness and database/schema readiness.' },
  DashboardController: { name: 'Dashboard', description: 'Authorized, bounded Booking and Accounting operational summaries.' },
};

const SUMMARIES: Record<string, string> = {
  'AuthController.signup': 'Create a Customer account',
  'AuthController.login': 'Sign in and obtain a Supabase session',
  'AuthController.me': 'Read the authenticated identity and role',
  'BookingsController.mine': 'List bookings owned by the authenticated Customer',
  'BookingsController.submit': 'Create a booking from a server-issued quote',
  'BookingsController.quote': 'Create a route-backed, server-priced booking quote',
  'BookingsController.detail': 'Read one Customer-owned booking',
  'BookingsController.cancel': 'Cancel an eligible unpaid booking',
  'BookingsController.reviewDecision': 'Accept or reject the current Booking Review offer',
  'FaceToFaceBookingsController.customers': 'Search Customers for an in-person booking',
  'FaceToFaceBookingsController.quote': 'Create a Staff-operated face-to-face quote',
  'FaceToFaceBookingsController.submit': 'Submit a Staff-operated face-to-face booking',
  'PaymentsController.checkout': 'Create or reuse a PayMongo test checkout',
  'PaymentsController.webhook': 'Receive a signed PayMongo test webhook',
  'PaymentsController.record': 'Record a manual payment receipt',
  'PaymentsController.pending': 'List manual receipts awaiting review',
  'PaymentsController.overdue': 'List overdue unpaid bookings for financial review',
  'PaymentsController.approve': 'Approve a verified manual payment',
  'PaymentsController.reject': 'Reject a manual payment receipt',
  'PaymentsController.reconcile': 'Reconcile a missed PayMongo paid callback',
  'PaymentsController.expireCheckout': 'Verify and expire an unpaid PayMongo checkout',
  'DriverController.list': 'List assignments owned by the authenticated Driver',
  'DriverController.detail': 'Read one Driver-owned assignment',
  'DriverController.navigation': 'Create an external navigation link for an approved stop',
  'DriverController.acknowledge': 'Acknowledge the current assignment',
  'DriverController.decline': 'Decline an assignment and begin recovery',
  'DriverController.enRoute': 'Mark the Driver as en route',
  'DriverController.arrive': 'Mark the Driver as arrived',
  'DriverController.start': 'Start the assigned trip',
  'DriverController.complete': 'Complete the trip and enter turnaround',
  'DriverTurnaroundController.current': 'Read the Driver’s active turnaround',
  'DriverTurnaroundController.completeItem': 'Complete a turnaround checklist item',
  'DriverTurnaroundController.reportIssue': 'Report an issue that blocks resource release',
  'StaffTurnaroundController.list': 'List active fleet turnarounds',
  'StaffTurnaroundController.resolveIssue': 'Resolve an inspected turnaround issue',
  'StaffTurnaroundController.release': 'Release ready Driver and vehicle resources',
  'DashboardController.summary': 'Read the live Booking and Accounting dashboard summary',
  'HealthController.live': 'Check whether the backend process is alive',
  'HealthController.ready': 'Check database connectivity and schema readiness',
};

function words(value: string) {
  return value.replace(/Controller$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase());
}

function configuredServer() {
  const value = process.env.PUBLIC_BACKEND_URL;
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      return url.toString().replace(/\/$/, '');
    }
  } catch { /* Ignore an invalid optional documentation server URL. */ }
  return undefined;
}

export function apiDocumentationEnabled() {
  if (process.env.API_DOCS_ENABLED === 'false') return false;
  return process.env.NODE_ENV !== 'production' || process.env.API_DOCS_ENABLED === 'true';
}

export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle('ROAMIGO Backend API')
    .setDescription('Interactive reference for Customer, Staff, Administrator and Driver workflows. Use synthetic non-production records for write requests.')
    .setVersion('1.0')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-API-Key' }, 'partnerKey')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'Supabase access token', description: 'Paste a Supabase access token for the selected role.' }, 'bearer');
  const server = configuredServer();
  if (server) builder.addServer(server, 'Configured backend');
  else builder.addServer('/', 'Current backend');

  const document = SwaggerModule.createDocument(app, builder.build(), {
    operationIdFactory: (controllerKey, methodKey) => `${controllerKey}.${methodKey}`,
  });

  for (const [path, pathItem] of Object.entries(document.paths)) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem?.[method] as OperationObject | undefined;
      if (!operation) continue;
      const [controller = '', handler = ''] = operation.operationId?.split('.') ?? [];
      const tag = TAGS[controller] ?? { name: words(controller), description: `${words(controller)} operations.` };
      operation.tags = [tag.name];
      operation.summary = SUMMARIES[operation.operationId ?? ''] ?? words(handler);
      const key = `${method.toUpperCase()} ${path}`;
      const isPublic = PUBLIC_OPERATIONS.has(key);
      operation.security = isPublic ? [] : [{ bearer: [] }];
      if (path.startsWith('/partner/v1/')) {
        operation.security = [{ partnerKey: [] }];
        operation.description = 'Read-only catalog:read access. Requires a valid, unexpired partner key. Limited to 60 requests per minute per key.';
      }
      operation.description ??= isPublic
        ? 'Public endpoint. No bearer token is required.'
        : 'Requires a valid Supabase bearer token and the route-specific role or record authorization.';
      if (key === 'POST /webhooks/paymongo/test') {
        operation.description = 'PayMongo test-mode webhook. Authentication uses the provider signature over the exact raw request body, not a bearer token.';
        operation.parameters = [
          ...(operation.parameters ?? []),
          { name: 'paymongo-signature', in: 'header', required: true, schema: { type: 'string' }, description: 'PayMongo endpoint signature header.' },
        ];
      }
    }
  }
  document.tags = [...new Map(Object.values(TAGS).map(tag => [tag.name, tag])).values()];
  return document;
}

export function setupApiDocumentation(app: INestApplication) {
  if (!apiDocumentationEnabled()) return;
  const document = createOpenApiDocument(app);
  app.getHttpAdapter().get('/openapi.json', (_request: unknown, response: { json(value: unknown): void }) => response.json(document));
  app.use('/docs', apiReference({
    content: document,
    theme: 'purple',
    metaData: { title: 'ROAMIGO API Reference' },
  }));
}
