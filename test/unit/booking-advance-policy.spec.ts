import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advancePolicyContract, assertAdvanceNotice, readAdvancePolicy } from '../../src/booking-options/advance-policy.js';
import { AdvancePolicyController } from '../../src/booking-options/advance-policy.controller.js';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { BookingType } from '../../src/generated/prisma/enums.js';

const row = { id: '00000000-0000-4000-8000-000000000115', minimumAdvanceDays: 3, version: 1, updatedAt: new Date('2026-12-01T00:00:00Z') };

describe('Online booking advance policy', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-03T05:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it.each([
    ['2026-12-02T15:59:59Z', '2026-12-02', '2026-12-05'],
    ['2026-12-02T16:00:00Z', '2026-12-03', '2026-12-06'],
    ['2026-12-30T16:00:00Z', '2026-12-31', '2027-01-03'],
    ['2028-02-26T16:00:00Z', '2028-02-27', '2028-03-01'],
    ['2027-02-26T16:00:00Z', '2027-02-27', '2027-03-02'],
  ])('calculates Manila calendar boundaries at %s', (now, serverDate, earliestDepartureDate) => {
    expect(advancePolicyContract(row, new Date(now))).toMatchObject({ serverDate, earliestDepartureDate, timezone: 'Asia/Manila', minimumAdvanceDays: 3 });
  });

  it('accepts midnight on the earliest day, without imposing a rolling 72-hour wait', async () => {
    const client = { $queryRaw: vi.fn().mockResolvedValue([row]) };
    await expect(assertAdvanceNotice(client as never, '2026-12-05T16:00:00Z')).resolves.toBeUndefined();
    await expect(assertAdvanceNotice(client as never, '2026-12-05T15:59:59Z')).rejects.toMatchObject({ response: {
      code: 'BOOKING_ADVANCE_NOTICE_REQUIRED', policy: expect.objectContaining({ earliestDepartureDate: '2026-12-06' }),
    } });
  });

  it.each([{ rows: [] }, { rows: [{ ...row, minimumAdvanceDays: 0 }] }, { rows: [{ ...row, minimumAdvanceDays: 1.5 }] }])('fails closed for missing or invalid policy rows', async ({ rows }) => {
    await expect(readAdvancePolicy({ $queryRaw: vi.fn().mockResolvedValue(rows) } as never)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns a recoverable service error when policy storage is unavailable', async () => {
    await expect(readAdvancePolicy({ $queryRaw: vi.fn().mockRejectedValue(new Error('Database unavailable')) } as never)).rejects.toMatchObject({ response: { code: 'BOOKING_ADVANCE_POLICY_UNAVAILABLE' } });
  });

  it.each([BookingType.CUSTOM_TRIP, BookingType.TOUR_PACKAGE])('rejects a prohibited %s quote before routing, pricing or persistence', async bookingType => {
    const prisma = { $queryRaw: vi.fn().mockResolvedValue([row]), bookingQuote: { create: vi.fn() } };
    const pricing = { quote: vi.fn() };
    const routing = { preview: vi.fn() };
    const service = new BookingsService(prisma as never, pricing as never, routing as never, {} as never, {} as never);
    const internals = service as unknown as { validateCreateRequest: () => void };
    vi.spyOn(internals, 'validateCreateRequest').mockImplementation(() => {});
    await expect(service.issueQuote('customer', { bookingType, startDatetime: '2026-12-04T01:00:00Z' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(pricing.quote).not.toHaveBeenCalled(); expect(routing.preview).not.toHaveBeenCalled(); expect(prisma.bookingQuote.create).not.toHaveBeenCalled();
  });

  it('rechecks changed policy before consuming an older quote', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ ...row, minimumAdvanceDays: 5, version: 2 }]),
      booking: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
      bookingQuote: { updateMany: vi.fn() },
    };
    const prisma = { ...tx, bookingQuote: { findFirst: vi.fn().mockResolvedValue({ id: 'quote', requestSnapshot: { startDatetime: '2026-12-06T01:00:00Z', stops: [] } }) },
      $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
    const service = new BookingsService(prisma as never, {} as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as { validateCreateRequest: () => void; validateBookingSelections: () => Promise<unknown>; hasEligibleInternalVehicle: () => Promise<boolean> };
    vi.spyOn(internals, 'validateCreateRequest').mockImplementation(() => {});
    vi.spyOn(internals, 'validateBookingSelections').mockResolvedValue({});
    vi.spyOn(internals, 'hasEligibleInternalVehicle').mockResolvedValue(true);
    await expect(service.submitQuote('customer', { quoteId: 'quote', idempotencyKey: 'retry-key' })).rejects.toMatchObject({ response: { code: 'BOOKING_ADVANCE_NOTICE_REQUIRED' } });
    expect(tx.bookingQuote.updateMany).not.toHaveBeenCalled(); expect(tx.booking.create).not.toHaveBeenCalled();
  });

  it('rechecks policy after pricing before persisting a new quote', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ ...row, minimumAdvanceDays: 5, version: 2 }]), bookingQuote: { create: vi.fn() } };
    const prisma = { $queryRaw: vi.fn().mockResolvedValue([row]), $transaction: (callback: (client: typeof tx) => unknown) => callback(tx) };
    const pricing = { quote: vi.fn().mockResolvedValue({ pricingConfigurationId: 'price', finalQuotedPrice: '1000', totalDistanceKm: '0', estimatedDurationMinutes: 60 }) };
    const service = new BookingsService(prisma as never, pricing as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as { validateCreateRequest: () => void; validateBookingSelections: () => Promise<unknown>; hasEligibleInternalVehicle: () => Promise<boolean> };
    vi.spyOn(internals, 'validateCreateRequest').mockImplementation(() => {});
    vi.spyOn(internals, 'validateBookingSelections').mockResolvedValue({ stops: [] });
    vi.spyOn(internals, 'hasEligibleInternalVehicle').mockResolvedValue(true);
    await expect(service.issueQuote('customer', { bookingType: BookingType.TOUR_PACKAGE, startDatetime: '2026-12-06T01:00:00Z', endDatetime: '2026-12-06T02:00:00Z' } as never)).rejects.toMatchObject({ response: { code: 'BOOKING_ADVANCE_NOTICE_REQUIRED' } });
    expect(pricing.quote).toHaveBeenCalledOnce(); expect(tx.bookingQuote.create).not.toHaveBeenCalled();
  });

  it('leaves staff face-to-face quotations exempt, even when notice storage is unavailable', async () => {
    const tx = { $queryRaw: vi.fn().mockRejectedValue(new Error('Notice storage unavailable')), bookingQuote: { create: vi.fn().mockResolvedValue({ id: 'staff-quote' }) } };
    const prisma = { ...tx, $transaction: (callback: (client: typeof tx) => unknown) => callback(tx) };
    const pricing = { quote: vi.fn().mockResolvedValue({ pricingConfigurationId: 'price', finalQuotedPrice: '1000', totalDistanceKm: '0', estimatedDurationMinutes: 60 }) };
    const service = new BookingsService(prisma as never, pricing as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as { requireFaceToFaceOperator: () => Promise<void>; validateCreateRequest: () => void; validateBookingSelections: () => Promise<unknown>; hasEligibleInternalVehicle: () => Promise<boolean> };
    vi.spyOn(internals, 'requireFaceToFaceOperator').mockResolvedValue(undefined);
    vi.spyOn(internals, 'validateCreateRequest').mockImplementation(() => {});
    vi.spyOn(internals, 'validateBookingSelections').mockResolvedValue({ stops: [] });
    vi.spyOn(internals, 'hasEligibleInternalVehicle').mockResolvedValue(true);
    await expect(service.issueFaceToFaceQuote('operator', { customerUserId: 'customer', reason: 'Customer present', bookingType: BookingType.TOUR_PACKAGE, startDatetime: '2026-12-03T06:00:00Z', endDatetime: '2026-12-03T07:00:00Z' } as never)).resolves.toMatchObject({ quoteId: 'staff-quote' });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('recovers a completed submission without reading changed or unavailable policy', async () => {
    const prisma = { booking: { findFirst: vi.fn().mockResolvedValue({ id: 'existing', quote: { id: 'quote' } }) }, $queryRaw: vi.fn() };
    const service = new BookingsService(prisma as never, {} as never, {} as never, {} as never, {} as never);
    await expect(service.submitQuote('customer', { quoteId: 'quote', idempotencyKey: 'same-key' })).resolves.toEqual({ id: 'existing' });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('Administrator booking policy persistence', () => {
  function setup(actor: unknown = { role: 'ADMIN', accountStatus: 'ACTIVE', staff: null }) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([row]), $executeRaw: vi.fn(),
      userProfile: { findUnique: vi.fn().mockResolvedValue(actor) },
      masterDataAudit: { create: vi.fn() },
    };
    const controller = new AdvancePolicyController({ $transaction: (callback: (client: typeof tx) => unknown) => callback(tx) } as never);
    const request = { user: { id: '00000000-0000-4000-8000-000000000001' } } as never;
    return { tx, controller, request };
  }
  it('checks the version before changing or auditing a setting', async () => {
    const { controller, request, tx } = setup();
    await expect(controller.update(request, { minimumAdvanceDays: 4, expectedVersion: 2 })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.$executeRaw).not.toHaveBeenCalled(); expect(tx.masterDataAudit.create).not.toHaveBeenCalled();
  });
  it('records before, after, actor and time through the existing audit store', async () => {
    const { controller, request, tx } = setup();
    tx.$executeRaw.mockImplementation(async () => { tx.$queryRaw.mockResolvedValue([{ ...row, minimumAdvanceDays: 4, version: 2 }]); return 1; });
    await expect(controller.update(request, { minimumAdvanceDays: 4, expectedVersion: 1 })).resolves.toMatchObject({ minimumAdvanceDays: 4, version: 2 });
    expect(tx.masterDataAudit.create).toHaveBeenCalledWith({ data: expect.objectContaining({ recordType: 'BOOKING_ADVANCE_POLICY', actorRole: 'ADMIN', before: expect.objectContaining({ minimumAdvanceDays: 3 }), after: expect.objectContaining({ minimumAdvanceDays: 4 }) }) });
  });
  it.each([
    { role: 'CUSTOMER', accountStatus: 'ACTIVE' }, { role: 'STAFF', accountStatus: 'ACTIVE' },
    { role: 'ADMIN', accountStatus: 'SUSPENDED' }, { role: 'ADMIN', accountStatus: 'ACTIVE', staff: { driver: {} } },
  ])('denies ineligible actors in the data layer', async actor => {
    const { controller, request, tx } = setup(actor);
    await expect(controller.update(request, { minimumAdvanceDays: 4, expectedVersion: 1 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});
