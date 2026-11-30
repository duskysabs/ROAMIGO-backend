import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { catchError, from, mergeMap, throwError } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/guards/supabase-auth.guard.js';
import { BOOKING_COMMAND_AUDIT, type BookingCommandMetadata } from './booking-command-audit.decorator.js';
import { auditReference, BookingCommandAuditService } from './booking-command-audit.service.js';

@Injectable()
export class BookingCommandAuditInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector, private readonly audit: BookingCommandAuditService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const metadata = this.reflector.get<BookingCommandMetadata>(BOOKING_COMMAND_AUDIT, context.getHandler());
    if (!metadata || context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    // Guards run before interceptors. Only a verified identity can enter this
    // business-command audit; raw tokens and client actor fields are ignored.
    const actor = auditReference(request.user?.id);
    if (!actor) throw new ServiceUnavailableException('Unable to verify command audit identity');
    const source: unknown = metadata.reference?.source === 'body' ? request.body : request.params;
    const reference = metadata.reference && typeof source === 'object' && source !== null
      ? (source as Record<string, unknown>)[metadata.reference.key] : null;
    return next.handle().pipe(catchError((error: unknown) => from(this.audit.record(metadata, actor, reference, error)).pipe(
      mergeMap(() => throwError(() => error)),
    )));
  }
}
