import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eligiblePairsWhere } from '../fleet/allocation-eligibility.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AccountStatus,
  BookingSalesChannel,
  BookingStatus,
  BookingType,
  NotificationType,
  StopType,
  UserRole,
} from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PricingQuoteGateway } from '../pricing/pricing-quote.gateway.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';
import { ListMyBookingsDto } from './dto/list-my-bookings.dto.js';
import { RoutingService } from '../routing/routing.service.js';
import { CEBU_SERVICE_AREA } from '../geoapify/cebu-service-area.js';
import { SubmitBookingQuoteDto } from './dto/submit-booking-quote.dto.js';
import { FaceToFaceQuoteDto } from './dto/face-to-face-booking.dto.js';
import { requireStaffOperator } from '../common/staff-operator.js';
import { TourPackagesReader } from '../tour-packages/tour-packages.reader.js';
import { VehicleTypesReader } from '../vehicle-types/vehicle-types.reader.js';
import { assertBookingTransition } from './booking-transition.policy.js';
import { paymentDeadline, requiresPaymentDeadlineReview } from '../payment-policies/payment-deadline.js';
import { assertAdvanceNotice } from '../booking-options/advance-policy.js';

type BookingOrigin =
  | { salesChannel: 'ONLINE'; operatorUserId?: never; reason?: never }
  | { salesChannel: 'FACE_TO_FACE'; operatorUserId: string; reason: string };
const onlineOrigin: BookingOrigin = { salesChannel: BookingSalesChannel.ONLINE };

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricingQuoteGateway: PricingQuoteGateway,
    private readonly routing: RoutingService,
    private readonly vehicleTypes: VehicleTypesReader,
    private readonly tourPackages: TourPackagesReader,
  ) {}

  /** Validates, prices, and persists a customer booking with its route stops. */
  async create(customerUserId: string, dto: CreateBookingDto) {
    this.validateCreateRequest(dto);
    const selection = await this.validateBookingSelections(dto);
    if (!(await this.hasEligibleInternalVehicle(dto))) {
      throw new BadRequestException(
        'No internal vehicle is available for the requested schedule',
      );
    }
    const routeStops = selection.stops ?? dto.stops!;

    // Customer input never supplies price, distance, or duration. Those values
    // must come from the backend-controlled pricing integration.
    const quote = await this.pricingQuoteGateway.quote({
      bookingType: dto.bookingType,
      vehicleTypeId: dto.vehicleTypeId,
      startDatetime: new Date(dto.startDatetime),
      endDatetime: new Date(dto.endDatetime),
      passengerCount: dto.passengerCount,
      stops: routeStops.map((stop) => ({
        stopType: stop.stopType,
        latitude: stop.latitude,
        longitude: stop.longitude,
        ...(stop.plannedStopMinutes ? { plannedStopMinutes: stop.plannedStopMinutes } : {}),
      })),
      tourPackageBasePrice: selection.tourPackageBasePrice,
      tourPackageDurationMinutes: selection.tourPackageDurationMinutes,
    });

    assertBookingTransition(BookingStatus.DRAFT, BookingStatus.AWAITING_PAYMENT);
    // Nested creation keeps the booking and its ordered stops atomic.
    return this.prisma.booking.create({
      data: {
        customerUserId,
        salesChannel: BookingSalesChannel.ONLINE,
        vehicleTypeId: dto.vehicleTypeId,
        bookingType: dto.bookingType,
        tourPackageId: dto.tourPackageId,
        startDatetime: new Date(dto.startDatetime),
        endDatetime: new Date(dto.endDatetime),
        passengerCount: dto.passengerCount,
        // A quote is not proof of payment. Payment confirmation is deliberately
        // owned by a future PayMongo/manual-payment workflow before the booking
        // can transition to CONFIRMED and receive a final assignment.
        bookingStatus: BookingStatus.AWAITING_PAYMENT,
        totalDistanceKm: quote.totalDistanceKm,
        estimatedDurationMinutes: quote.estimatedDurationMinutes,
        finalQuotedPrice: quote.finalQuotedPrice,
        notes: dto.notes,
        stops: {
          create: routeStops.map((stop, index) => ({
            sequenceNumber: index + 1,
            stopType: stop.stopType,
            locationName: stop.locationName,
            formattedAddress: stop.formattedAddress,
            latitude: stop.latitude,
            longitude: stop.longitude,
            activity: stop.activity,
            plannedStopMinutes: stop.plannedStopMinutes,
          })),
        },
        // Keep the configuration snapshot with the accepted booking. Future
        // Admin price changes must not rewrite historical quote evidence.
        pricingCalculations: {
          create: {
            pricingConfigId: quote.pricingConfigurationId,
            baseRateUsed: quote.baseRateUsed,
            distanceKm: quote.totalDistanceKm,
            tripDurationMinutes: quote.estimatedDurationMinutes,
            bookingDemandCount: 0,
            vehicleAvailability: 0,
            driverAvailability: 0,
            suggestedAmount: quote.finalQuotedPrice,
            adjustmentPercentage: quote.adjustmentPercentage,
            modelVersion: quote.modelVersion,
            pricingBreakdown: quote.pricingBreakdown,
          },
        },
      },
      include: { stops: { orderBy: { sequenceNumber: 'asc' } } },
    });
  }

  async previewQuote(dto: CreateBookingDto) {
    this.validateCreateRequest(dto);
    const selection = await this.validateBookingSelections(dto);
    const routeStops = selection.stops ?? dto.stops!;
    const quote = await this.pricingQuoteGateway.quote({
      bookingType: dto.bookingType,
      vehicleTypeId: dto.vehicleTypeId,
      startDatetime: new Date(dto.startDatetime),
      endDatetime: new Date(dto.endDatetime),
      passengerCount: dto.passengerCount,
      stops: routeStops.map((stop) => ({
        stopType: stop.stopType,
        latitude: stop.latitude,
        longitude: stop.longitude,
        ...(stop.plannedStopMinutes ? { plannedStopMinutes: stop.plannedStopMinutes } : {}),
      })),
      tourPackageBasePrice: selection.tourPackageBasePrice,
      tourPackageDurationMinutes: selection.tourPackageDurationMinutes,
    });
    const hasInternalVehicle = await this.hasEligibleInternalVehicle(dto);
    // Quote preview does not reserve capacity. #14 adds a signed, expiring quote
    // context for tamper-resistant booking submission.
    return {
      currency: 'PHP',
      totalDistanceKm: quote.totalDistanceKm,
      estimatedDurationMinutes: quote.estimatedDurationMinutes,
      finalQuotedPrice: quote.finalQuotedPrice,
      pricingMode: quote.modelVersion,
      pricingBreakdown: quote.pricingBreakdown,
      resourceAvailability: hasInternalVehicle
        ? 'AVAILABLE'
        : 'REVIEW_REQUIRED',
    };
  }

  async issueQuote(customerUserId: string, dto: CreateBookingDto) {
    return this.issueScopedQuote(customerUserId, dto, onlineOrigin);
  }

  async issueFaceToFaceQuote(operatorUserId: string, dto: FaceToFaceQuoteDto) {
    const { customerUserId, reason, ...request } = dto;
    await this.prisma.$transaction((tx) => this.requireFaceToFaceOperator(tx, operatorUserId, customerUserId));
    return this.issueScopedQuote(customerUserId, request, {
      salesChannel: BookingSalesChannel.FACE_TO_FACE, operatorUserId, reason,
    });
  }

  async searchFaceToFaceCustomers(operatorUserId: string, query: string) {
    const term = query.trim();
    if (term.length < 3 || term.length > 80) throw new BadRequestException('Search with 3 to 80 characters');
    return this.prisma.$transaction(async tx => {
      await requireStaffOperator(tx, operatorUserId);
      const customers = await tx.userProfile.findMany({
        where: { role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE,
          OR: [{ staff: { is: null } }, { staff: { is: { driver: { is: null } } } }],
          AND: [{ OR: [{ firstName: { contains: term, mode: 'insensitive' } }, { lastName: { contains: term, mode: 'insensitive' } }, { phoneNumber: { contains: term } }] }],
        },
        select: { userId: true, firstName: true, lastName: true, phoneNumber: true },
        orderBy: [{ lastName: 'asc' }, { userId: 'asc' }], take: 20,
      });
      return customers.map(customer => ({ id: customer.userId, name: `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim(), phone: customer.phoneNumber }));
    }, { timeout: 15_000 });
  }

  private async requireFaceToFaceOperator(tx: Prisma.TransactionClient, operatorUserId: string, customerUserId: string) {
    await requireStaffOperator(tx, operatorUserId);
    const customer = await tx.userProfile.findUnique({ where: { userId: customerUserId } });
    if (!customer || customer.role !== UserRole.CUSTOMER || customer.accountStatus !== AccountStatus.ACTIVE) {
      throw new BadRequestException('An active Customer profile is required');
    }
  }

  private async issueScopedQuote(customerUserId: string, dto: CreateBookingDto, origin: BookingOrigin) {
    this.validateCreateRequest(dto);
    if (origin.salesChannel === BookingSalesChannel.ONLINE) await assertAdvanceNotice(this.prisma, dto.startDatetime);
    const selection = await this.validateBookingSelections(dto);
    const routePreview =
      dto.bookingType === BookingType.CUSTOM_TRIP
        ? await this.routeCustomTrip(dto)
        : null;
    const routeStops = routePreview?.stops ?? selection.stops ?? dto.stops!;
    const quote = await this.pricingQuoteGateway.quote({
      bookingType: dto.bookingType,
      vehicleTypeId: dto.vehicleTypeId,
      startDatetime: new Date(dto.startDatetime),
      endDatetime: new Date(dto.endDatetime),
      passengerCount: dto.passengerCount,
      stops: routeStops.map((stop) => ({
        stopType: stop.stopType,
        latitude: stop.latitude,
        longitude: stop.longitude,
        ...(stop.plannedStopMinutes ? { plannedStopMinutes: stop.plannedStopMinutes } : {}),
      })),
      tourPackageBasePrice: selection.tourPackageBasePrice,
      tourPackageDurationMinutes: selection.tourPackageDurationMinutes,
      routeDistanceKm: routePreview?.totalDistanceKm,
      routeDurationMinutes: routePreview?.estimatedDurationMinutes,
    });
    const hasInternalVehicle = await this.hasEligibleInternalVehicle(dto);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const publicRoute = routePreview ? {
      geometry: routePreview.geometry,
      totalDistanceKm: quote.totalDistanceKm,
      estimatedDurationMinutes: quote.estimatedDurationMinutes,
      stops: routePreview.stops.map((stop, index) => ({
        placeId: dto.routePlaceIds![index],
        serviceArea: routePreview.serviceArea,
        locationName: stop.locationName,
        formattedAddress: stop.formattedAddress,
        latitude: stop.latitude,
        longitude: stop.longitude,
      })),
    } : null;
    // DTO instances are not Prisma JSON values. Serialize only the validated
    // request snapshot so it is stable across class-transformer boundaries.
    const requestSnapshot = JSON.parse(
      JSON.stringify({ ...dto, stops: routeStops }),
    ) as Prisma.InputJsonObject;
    const createQuote = (client: Pick<Prisma.TransactionClient, 'bookingQuote'>) => client.bookingQuote.create({
      data: {
        customerUserId,
        salesChannel: origin.salesChannel,
        operatorUserId: origin.operatorUserId,
        operatorReason: origin.reason,
        bookingType: dto.bookingType,
        vehicleTypeId: dto.vehicleTypeId,
        tourPackageId: dto.tourPackageId,
        requestSnapshot,
        routeEvidence: routePreview
          ? (JSON.parse(JSON.stringify(routePreview)) as Prisma.InputJsonObject)
          : undefined,
        pricingConfigId: quote.pricingConfigurationId,
        totalDistanceKm: quote.totalDistanceKm,
        estimatedDurationMinutes: quote.estimatedDurationMinutes,
        finalQuotedPrice: quote.finalQuotedPrice,
        pricingModelVersion: quote.modelVersion,
        baseRateUsed: quote.baseRateUsed,
        pricingBreakdown: quote.pricingBreakdown,
        expiresAt,
      },
    });
    const stored = origin.operatorUserId
      ? await this.prisma.$transaction(async (tx) => {
          await this.requireFaceToFaceOperator(tx, origin.operatorUserId!, customerUserId);
          return createQuote(tx);
        }, { timeout: 15_000 })
      : await this.prisma.$transaction(async tx => {
          await assertAdvanceNotice(tx, dto.startDatetime, true);
          return createQuote(tx);
        });
    return {
      quoteId: stored.id,
      ...(publicRoute ? { route: publicRoute } : {}),
      currency: 'PHP',
      totalDistanceKm: quote.totalDistanceKm,
      estimatedDurationMinutes: quote.estimatedDurationMinutes,
      finalQuotedPrice: quote.finalQuotedPrice,
      expiresAt,
      pricingMode: quote.modelVersion,
      pricingBreakdown: quote.pricingBreakdown,
      resourceAvailability: hasInternalVehicle
        ? 'AVAILABLE'
        : 'REVIEW_REQUIRED',
    };
  }

  private async routeCustomTrip(dto: CreateBookingDto) {
    if (!dto.routePlaceIds)
      throw new BadRequestException(
        'Custom Trip quotes require ordered location selections',
      );
    if (dto.routeStopMinutes && (dto.routeStopMinutes.length !== dto.routePlaceIds.length || dto.routeStopMinutes.some(minutes => !Number.isSafeInteger(minutes) || minutes < 0 || minutes > 1440))) throw new BadRequestException('Stop durations must match the ordered route locations and use whole minutes from 0 to 1,440.');
    const preview = await this.routing.preview({ placeIds: dto.routePlaceIds });
    return {
      ...preview,
      stops: preview.stops.map((stop, index) => ({
        stopType:
          index === 0
            ? StopType.PICKUP
            : index === preview.stops.length - 1
              ? StopType.DROPOFF
              : StopType.INTERMEDIATE,
        locationName: stop.formattedAddress,
        formattedAddress: stop.formattedAddress,
        latitude: stop.latitude,
        longitude: stop.longitude,
        plannedStopMinutes: dto.routeStopMinutes?.[index] ?? 0,
      })),
    };
  }

  async submitQuote(customerUserId: string, command: SubmitBookingQuoteDto) {
    return this.submitScopedQuote(customerUserId, command, onlineOrigin);
  }

  async submitFaceToFaceQuote(operatorUserId: string, command: SubmitBookingQuoteDto) {
    const quote = await this.prisma.$transaction(async (tx) => {
      await requireStaffOperator(tx, operatorUserId);
      return tx.bookingQuote.findFirst({ where: {
        id: command.quoteId, salesChannel: BookingSalesChannel.FACE_TO_FACE, operatorUserId,
      } });
    });
    if (!quote) throw new NotFoundException('Face-to-face quote not found');
    if (!quote.operatorReason) throw new ConflictException('Face-to-face quote provenance is incomplete');
    return this.submitScopedQuote(quote.customerUserId, command, {
      salesChannel: BookingSalesChannel.FACE_TO_FACE, operatorUserId, reason: quote.operatorReason,
    });
  }

  private async submitScopedQuote(customerUserId: string, command: SubmitBookingQuoteDto, origin: BookingOrigin) {
    if (!command.idempotencyKey?.trim()) {
      throw new BadRequestException('An idempotency key is required');
    }
    const existing = await this.findSubmission(this.prisma, customerUserId, command, origin);
    if (existing) return existing;
    const quote = await this.prisma.bookingQuote.findFirst({
      where: {
        id: command.quoteId,
        customerUserId,
        salesChannel: origin.salesChannel,
        operatorUserId: origin.operatorUserId ?? null,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { pricingConfiguration: true },
    });
    if (!quote) {
      const completed = await this.findSubmission(this.prisma, customerUserId, command, origin);
      if (completed) return completed;
      throw new BadRequestException(
        'Quote is expired, consumed, or unavailable',
      );
    }
    const snapshot = quote.requestSnapshot as unknown as CreateBookingDto;
    if (snapshot.bookingType === BookingType.CUSTOM_TRIP &&
        (!quote.routeEvidence || typeof quote.routeEvidence !== 'object' || Array.isArray(quote.routeEvidence) || quote.routeEvidence.serviceArea !== CEBU_SERVICE_AREA)) {
      throw new BadRequestException({ statusCode: 400, code: 'LOCATION_SERVICE_AREA_REQUOTE', message: 'Request a new quotation to verify all locations are within Cebu, Philippines.', retryable: false });
    }
    // Recheck availability immediately before durable consumption. An
    // unavailable internal vehicle may enter the explicit review path, but it
    // never creates a reservation or assignment.
    this.validateCreateRequest(snapshot);
    await this.validateBookingSelections(snapshot);
    const hasInternalVehicle = await this.hasEligibleInternalVehicle(snapshot);
    if (!hasInternalVehicle && !command.requestReviewIfUnavailable) {
      throw new BadRequestException(
        'No internal vehicle is available. Submit with requestReviewIfUnavailable=true to request staff review',
      );
    }
    const initialStatus = hasInternalVehicle
      ? BookingStatus.AWAITING_PAYMENT
      : BookingStatus.BOOKING_REVIEW;
    assertBookingTransition(BookingStatus.DRAFT, initialStatus);
    const stops = snapshot.stops ?? [];
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (origin.operatorUserId) await this.requireFaceToFaceOperator(tx, origin.operatorUserId, customerUserId);
        const retry = await this.findSubmission(tx, customerUserId, command, origin);
        if (retry) return retry;
        if (origin.salesChannel === BookingSalesChannel.ONLINE) await assertAdvanceNotice(tx, snapshot.startDatetime, true);
        // Claim before writing the booking so only one request can consume a quote.
        // A failed transaction rolls this claim back with the booking write.
        const claimed = await tx.bookingQuote.updateMany({
          where: {
            id: quote.id,
            customerUserId,
            salesChannel: origin.salesChannel,
            operatorUserId: origin.operatorUserId ?? null,
            consumedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { consumedAt: new Date() },
        });
        if (claimed.count !== 1) {
          const completed = await this.findSubmission(tx, customerUserId, command, origin);
          if (completed) return completed;
          throw new BadRequestException(
            'Quote is expired, consumed, or unavailable',
          );
        }
        await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(190016)::text`;
        const policy = await tx.paymentPolicy.findFirst({ where: { isActive: true } });
        const submittedAt = new Date();
        const paymentDueAt = policy ? paymentDeadline(policy, new Date(snapshot.startDatetime), submittedAt) : null;
        const requiresPaymentReview = policy?.lateBookingMode === 'REVIEW' && paymentDueAt !== null && paymentDueAt <= submittedAt;
        const submissionStatus = requiresPaymentReview ? BookingStatus.BOOKING_REVIEW : initialStatus;
        assertBookingTransition(BookingStatus.DRAFT, submissionStatus);
        const deadline = policy ? {
          paymentDueAt,
          paymentPolicySnapshot: { policyId: policy.id, timezone: 'Asia/Manila', daysBefore: policy.daysBefore, cutoffMinute: policy.cutoffMinute, lateBookingMode: policy.lateBookingMode, graceMinutes: policy.graceMinutes, requiresPaymentReview, appliedAt: submittedAt.toISOString(), automaticCancellationEnabled: false },
        } : {};
        const booking = await tx.booking.create({
          data: {
            ...deadline,
            customerUserId,
            salesChannel: origin.salesChannel,
            idempotencyKey: command.idempotencyKey,
            vehicleTypeId: snapshot.vehicleTypeId,
            bookingType: snapshot.bookingType,
            tourPackageId: snapshot.tourPackageId,
            startDatetime: new Date(snapshot.startDatetime),
            endDatetime: new Date(snapshot.endDatetime),
            passengerCount: snapshot.passengerCount,
            bookingStatus: submissionStatus,
            totalDistanceKm: quote.totalDistanceKm,
            estimatedDurationMinutes: quote.estimatedDurationMinutes,
            finalQuotedPrice: quote.finalQuotedPrice,
            notes: snapshot.notes,
            stops: {
              create: stops.map((stop: any, index) => ({
                sequenceNumber: index + 1,
                stopType: stop.stopType,
                locationName: stop.locationName,
                formattedAddress: stop.formattedAddress,
                latitude: stop.latitude,
                longitude: stop.longitude,
                activity: stop.activity,
                plannedStopMinutes: stop.plannedStopMinutes,
              })),
            },
            pricingCalculations: {
              create: {
                pricingConfigId: quote.pricingConfigId,
                baseRateUsed: quote.baseRateUsed ?? quote.pricingConfiguration.baseRate,
                distanceKm: quote.totalDistanceKm,
                tripDurationMinutes: quote.estimatedDurationMinutes,
                bookingDemandCount: 0,
                vehicleAvailability: hasInternalVehicle ? 1 : 0,
                driverAvailability: hasInternalVehicle ? 1 : 0,
                suggestedAmount: quote.finalQuotedPrice,
                adjustmentPercentage: 0,
                modelVersion: quote.pricingModelVersion ?? 'admin-fixed-v1',
                ...(quote.pricingBreakdown ? { pricingBreakdown: quote.pricingBreakdown } : {}),
              },
            },
          },
        });
        await tx.bookingQuote.update({
          where: { id: quote.id },
          data: { bookingId: booking.id },
        });
        await tx.bookingTransition.create({
          data: {
            bookingId: booking.id,
            actorUserId: origin.operatorUserId ?? customerUserId,
            previousState: BookingStatus.DRAFT,
            nextState: submissionStatus,
            reason: requiresPaymentReview ? 'Payment cutoff passed; Staff review required before any payment or allocation' : origin.operatorUserId ? `Face-to-face booking: ${origin.reason}` : hasInternalVehicle
              ? 'Customer accepted server-issued quote'
              : 'Customer requested staff review because no internal vehicle was available',
          },
        });
        if (submissionStatus === BookingStatus.BOOKING_REVIEW) {
          const recipients = await tx.userProfile.findMany({
            where: {
              role: { in: [UserRole.ADMIN, UserRole.STAFF] },
              accountStatus: AccountStatus.ACTIVE,
            },
            select: { userId: true },
          });
          if (recipients.length) {
            await tx.notification.createMany({
              data: recipients.map(({ userId }) => ({
                recipientUserId: userId,
                notificationType: NotificationType.BOOKING,
                title: requiresPaymentReview ? 'Booking requires payment deadline review' : 'Booking requires resource review',
                message: requiresPaymentReview ? `Booking ${booking.id} was requested after its payment cutoff. Review the schedule with the Customer; payment and allocation remain blocked.` : `Booking ${booking.id} requires an outsourced vehicle and driver review.`,
                actionUrl: `/staff/bookings/${booking.id}?review=1`,
              })),
            });
          }
        }
        return booking;
      }, origin.operatorUserId ? { timeout: 15_000 } : undefined);
    } catch (error) {
      // A competing request may commit the same customer key after our lookup.
      if (typeof error === 'object' && error !== null &&
          'code' in error && error.code === 'P2002') {
        const completed = await this.findSubmission(this.prisma, customerUserId, command, origin);
        if (completed) return completed;
        throw new ConflictException('Idempotency key or quote is already used by another booking command');
      }
      throw error;
    }
  }

  private async findSubmission(
    client: Pick<Prisma.TransactionClient, 'booking'>,
    customerUserId: string,
    command: SubmitBookingQuoteDto,
    origin: BookingOrigin,
  ) {
    const existing = await client.booking.findFirst({
      where: { customerUserId, idempotencyKey: command.idempotencyKey, salesChannel: origin.salesChannel },
      include: { quote: { select: { id: true, operatorUserId: true } } },
    });
    if (!existing) return null;
    if (existing.quote?.id !== command.quoteId || (existing.quote.operatorUserId ?? undefined) !== origin.operatorUserId) {
      throw new ConflictException('Idempotency key is already bound to another quote');
    }
    const { quote: _quote, ...booking } = existing;
    return booking;
  }

  private validateCreateRequest(dto: CreateBookingDto) {
    const startDatetime = new Date(dto.startDatetime);
    const endDatetime = new Date(dto.endDatetime);

    if (endDatetime <= startDatetime) {
      throw new BadRequestException(
        'End datetime must be after start datetime',
      );
    }

    if (
      (dto.bookingType === BookingType.TOUR_PACKAGE && !dto.tourPackageId) ||
      (dto.bookingType === BookingType.CUSTOM_TRIP && dto.tourPackageId)
    ) {
      throw new BadRequestException(
        'Booking type and tour package selection do not match',
      );
    }

    if (dto.bookingType === BookingType.TOUR_PACKAGE) {
      return;
    }

    // Place IDs are resolved and ordered by the routing boundary before quote
    // issuance. Do not require the legacy client-coordinate stop payload.
    if (dto.routePlaceIds) return;

    const stops = dto.stops ?? [];
    if (
      stops[0]?.stopType !== StopType.PICKUP ||
      stops.at(-1)?.stopType !== StopType.DROPOFF
    ) {
      throw new BadRequestException(
        'The route must begin with a pickup and end with a dropoff',
      );
    }

    if (
      stops.filter((stop) => stop.stopType === StopType.PICKUP).length !== 1 ||
      stops.filter((stop) => stop.stopType === StopType.DROPOFF).length !== 1
    ) {
      throw new BadRequestException(
        'The route must contain one pickup and one dropoff',
      );
    }
  }

  private async validateBookingSelections(dto: CreateBookingDto) {
    const vehicleType = await this.vehicleTypes.findActiveForBooking(dto.vehicleTypeId);

    if (!vehicleType) {
      throw new BadRequestException('Selected vehicle type was not found');
    }

    if (!dto.tourPackageId) {
      return {};
    }

    // Only staff-approved, active packages may enter the pricing workflow.
    const tourPackage = await this.tourPackages.findActiveForBooking(dto.tourPackageId);

    if (!tourPackage) {
      throw new BadRequestException('Selected tour package is not available');
    }

    if (tourPackage.stops.length < 2) {
      throw new BadRequestException(
        'Selected tour package has no complete route',
      );
    }

    // Snapshot approved package stops so future package edits cannot rewrite history.
    return {
      stops: tourPackage.stops,
      tourPackageBasePrice: tourPackage.basePrice,
      tourPackageDurationMinutes: tourPackage.estimatedDurationMinutes,
    };
  }

  /**
   * Checks company-fleet readiness without reserving a vehicle. Drivers are
   * fixed to their designated vehicles, so selection remains vehicle-centric.
   */
  private async hasEligibleInternalVehicle(dto: CreateBookingDto) {
    const eligibleVehicle = await this.prisma.vehicle.findFirst({
      where: eligiblePairsWhere({ vehicleTypeId: dto.vehicleTypeId, passengerCount: dto.passengerCount, startDatetime: new Date(dto.startDatetime), endDatetime: new Date(dto.endDatetime) }),
      select: { id: true },
    });
    return Boolean(eligibleVehicle);
  }

  /** Returns an explicit customer-safe booking page, never a global list. */
  async findMine(customerUserId: string, query?: ListMyBookingsDto) {
    const limit = query?.limit ?? 20;
    const bookings = await this.prisma.booking.findMany({
      where: {
        customerUserId,
        ...(query?.status ? { bookingStatus: query.status } : {}),
      },
      include: {
        tourPackage: true,
        vehicleType: true,
        stops: { orderBy: { sequenceNumber: 'asc' } },
        assignments: { select: { assignmentStatus: true } },
        payments: { include: { refunds: { select: { refundStatus: true } } } },
        cancellation: { select: { cancellationStatus: true } },
        outsourcedDetails: true,
        pricingCalculations: { select: { pricingBreakdown: true }, orderBy: { calculatedAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(query?.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const items = bookings.slice(0, limit);
    return {
      items: items.map((booking) => this.toCustomerBooking(booking)),
      nextCursor: bookings.length > limit ? (items.at(-1)?.id ?? null) : null,
    };
  }

  /** Retrieves a single booking only when the customer owns it. */
  async findOneMine(customerUserId: string, bookingId: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, customerUserId },
      include: {
        tourPackage: true,
        vehicleType: true,
        stops: { orderBy: { sequenceNumber: 'asc' } },
        assignments: { select: { assignmentStatus: true } },
        payments: { include: { refunds: { select: { refundStatus: true } } } },
        receivable: true,
        cancellation: { select: { cancellationStatus: true } },
        outsourcedDetails: true,
        pricingCalculations: { select: { pricingBreakdown: true }, orderBy: { calculatedAt: 'desc' }, take: 1 },
      },
    });

    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    return this.toCustomerBooking(booking);
  }

  // Booking, payment, assignment, cancellation, and refund state are distinct
  // fields in the customer contract. Do not collapse them into bookingStatus.
  private toCustomerBooking(booking: any) {
    return {
      id: booking.id,
      bookingType: booking.bookingType,
      bookingStatus: booking.bookingStatus,
      startDatetime: booking.startDatetime,
      endDatetime: booking.endDatetime,
      passengerCount: booking.passengerCount,
      totalDistanceKm: booking.totalDistanceKm.toString(),
      estimatedDurationMinutes: booking.estimatedDurationMinutes,
      finalQuotedPrice: booking.finalQuotedPrice.toString(),
      pricingBreakdown: booking.pricingCalculations?.[0]?.pricingBreakdown ?? null,
      createdAt: booking.createdAt,
      paymentDueAt: booking.paymentDueAt ?? null,
      paymentPolicy: booking.paymentPolicySnapshot ?? null,
      requiresPaymentReview: requiresPaymentDeadlineReview(booking.paymentPolicySnapshot),
      tourPackage: booking.tourPackage
        ? { id: booking.tourPackage.id, name: booking.tourPackage.packageName }
        : null,
      vehicleType: {
        id: booking.vehicleType.id,
        name: booking.vehicleType.vehicleType,
      },
      stops: booking.stops.map((stop: any) => ({
        sequenceNumber: stop.sequenceNumber,
        stopType: stop.stopType,
        locationName: stop.locationName,
        formattedAddress: stop.formattedAddress,
        latitude: stop.latitude.toString(),
        longitude: stop.longitude.toString(),
      })),
      salesChannel: booking.salesChannel,
      outsourcedDetails: booking.outsourcedDetails
        ? {
            version: booking.outsourcedDetails.version,
            customerTerms: booking.outsourcedDetails.customerTerms,
            vehicleModel: booking.outsourcedDetails.vehicleModel,
            plateNumber: booking.outsourcedDetails.plateNumber,
            vehicleProvider: booking.outsourcedDetails.vehicleProvider,
            driverName: booking.outsourcedDetails.driverName,
            driverContact: booking.outsourcedDetails.driverContact,
            recordedAt: booking.outsourcedDetails.recordedAt,
          }
        : null,
      paymentStates: booking.payments.map(
        (payment: any) => payment.paymentStatus,
      ),
      assignmentStates: booking.assignments.map(
        (assignment: any) => assignment.assignmentStatus,
      ),
      cancellationState: booking.cancellation?.cancellationStatus ?? null,
      refundStates: booking.payments.flatMap((payment: any) =>
        payment.refunds.map((refund: any) => refund.refundStatus),
      ),
    };
  }
}
