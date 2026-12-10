const VALID_MODES = new Set(["ONSITE", "REMOTE", "EITHER"]);
const VALID_DRIVING_TYPES = new Set(["PASSENGER_E_HAILING", "DELIVERY", "OTHER"]);
function detailsObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function skillSupportsDeliveryMode(details: unknown, legacyModes: readonly string[], mode: "ONSITE" | "REMOTE"): boolean {
  const configured = detailsObject(details).serviceModes;
  const modes = Array.isArray(configured) && configured.length ? configured.filter((item): item is string => typeof item === "string" && VALID_MODES.has(item)) : legacyModes;
  return modes.includes(mode) || modes.includes("EITHER");
}
export function skillTravelDistanceKm(details: unknown, legacyDistanceKm: number): number {
  const value = detailsObject(details).maxTravelDistanceKm;
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 200 ? value : legacyDistanceKm;
}
export function isMatchingDrivingSubtype(skillCategory: string, requestedType: string | null | undefined, providerDetails: unknown): boolean {
  if (skillCategory.trim().toLocaleLowerCase("en-ZA") !== "driving") return true;
  if (!requestedType) return true; // Legacy requests created before subtype selection remain serviceable.
  if (!VALID_DRIVING_TYPES.has(requestedType)) return false;
  return detailsObject(providerDetails).drivingServiceType === requestedType;
}
