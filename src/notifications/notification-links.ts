/** Adapt previously stored Customer links without rewriting notification history. */
export function notificationActionUrl(value: string | null): string | null {
  if (value && /^\/bookings\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    return value.replace('/bookings/', '/my-bookings/');
  }
  return value;
}
