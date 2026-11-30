import { SetMetadata } from '@nestjs/common';

export const BOOKING_COMMAND_AUDIT = 'booking-command-audit';
export type BookingCommandMetadata = {
  command: 'ONLINE_EXPIRE' | 'ONLINE_RECONCILE' | 'ONLINE_CHECKOUT' | 'SUBMIT' | 'QUOTE' | 'OPERATOR_SUBMIT' | 'OPERATOR_QUOTE' | 'CANCEL_UNPAID' |
    'REVIEW_DECISION' | 'REVIEW_REJECT' | 'REVIEW_CLAIM' | 'REVIEW_RELEASE' | 'REVIEW_TAKEOVER' | 'OUTSOURCED_DETAILS' | 'RECEIPT_RECORD' |
    'RECEIPT_APPROVE' | 'RECEIPT_REJECT' | 'ALLOCATION_RETRY' | 'DRIVER_ACKNOWLEDGE' |
    'DRIVER_DECLINE' | 'DRIVER_EN_ROUTE' | 'DRIVER_ARRIVE' | 'DRIVER_START' | 'DRIVER_COMPLETE' | 'EXPIRE_RESPONSES';
  subject: 'BOOKING' | 'QUOTE' | 'PAYMENT' | 'ASSIGNMENT' | 'NONE';
  reference?: { source: 'params' | 'body'; key: string };
};

export const AuditBookingCommand = (metadata: BookingCommandMetadata) => SetMetadata(BOOKING_COMMAND_AUDIT, metadata);
