const CLOSED_SERVICE_STATUSES = new Set(["COMPLETED", "CANCELLED"]);

/** Contact details are shared only while a service is active. */
export function serviceContactPhone(status: string, phone: string | null | undefined): string | null {
  if (CLOSED_SERVICE_STATUSES.has(status)) return null;
  const value = phone?.trim();
  return value || null;
}
