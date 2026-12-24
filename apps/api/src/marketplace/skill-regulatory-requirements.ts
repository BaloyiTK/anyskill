
const DRIVING_EVIDENCE_GROUPS: Record<string, Array<{ label: string; aliases: string[] }>> = {
  DEFAULT: [
    { label: "Driver's Licence", aliases: ["drivers licence", "driving licence", "driver licence"] },
    { label: "Professional Driving Permit (PrDP)", aliases: ["professional driving permit", "prdp"] },
  ],
  PASSENGER_E_HAILING: [
    { label: "Driver's Licence", aliases: ["drivers licence", "driving licence", "driver licence"] },
    { label: "Professional Driving Permit (PrDP)", aliases: ["professional driving permit", "prdp"] },
    { label: "Vehicle operating licence", aliases: ["vehicle operating licence", "operating licence", "operating license"] },
    { label: "Vehicle licence disc", aliases: ["vehicle licence disc", "vehicle license disc", "licence disc", "license disc"] },
  ],
};

export function normalizeSkillEvidenceName(value: unknown): string {
  return String(value ?? "").toLocaleLowerCase("en-ZA")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Required Driving evidence is shared by admin/API validation; optional documents never appear here. */
export function getMissingRequiredDrivingEvidence(qualifications: unknown, serviceType: unknown): string[] {
  const items = Array.isArray(qualifications)
    ? qualifications.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
    : [];
  const groups = DRIVING_EVIDENCE_GROUPS[String(serviceType ?? "")] ?? DRIVING_EVIDENCE_GROUPS.DEFAULT ?? [];
  return groups.filter((group) => !items.some((item) => {
    const name = normalizeSkillEvidenceName(item.name);
    const attachment = typeof item.attachmentUrl === "string" ? item.attachmentUrl.trim() : "";
    return Boolean(attachment) && group.aliases.some((alias) => name === normalizeSkillEvidenceName(alias)
      || name.includes(normalizeSkillEvidenceName(alias)));
  })).map((group) => group.label);
}

export function getRequiredDrivingEvidence(qualifications: unknown, serviceType: unknown): Array<Record<string, unknown>> {
  const items = Array.isArray(qualifications)
    ? qualifications.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
    : [];
  const groups = DRIVING_EVIDENCE_GROUPS[String(serviceType ?? "")] ?? DRIVING_EVIDENCE_GROUPS.DEFAULT ?? [];
  return groups.map((group) => items.find((item) => {
    const name = normalizeSkillEvidenceName(item.name);
    const attachment = typeof item.attachmentUrl === "string" ? item.attachmentUrl.trim() : "";
    return Boolean(attachment) && group.aliases.some((alias) => name === normalizeSkillEvidenceName(alias)
      || name.includes(normalizeSkillEvidenceName(alias)));
  })).filter((item): item is Record<string, unknown> => Boolean(item));
}

export type SkillRegulatoryReview = {
  reviewRequired: boolean;
  authority: string;
  scopeNote: string;
  evidenceToCheck: string[];
};

const REQUIREMENTS: Array<{ match: string[]; value: SkillRegulatoryReview }> = [
  {
    match: ["driving", "e-hailing", "ride-hailing"],
    value: {
      reviewRequired: true,
      authority: "Department of Transport / Provincial Regulatory Entity",
      scopeNote: "Confirm the actual service type. Passenger transport for reward/e-hailing requires the applicable driver permit and a valid operating licence for the vehicle. Delivery and other driving work have different vehicle- and goods-class requirements. AnySkill must separately register its app and platform with the NPTR; passenger/e-hailing dispatch stays disabled until that registration is confirmed and trip-based pricing is implemented.",
      evidenceToCheck: ["Driver's Licence (required)", "Professional Driving Permit (PrDP) (required)", "Medical Certificate (optional)", "Vehicle operating licence for passenger/e-hailing services", "Vehicle documents and required safety equipment where applicable"],
    },
  },
  {
    match: ["electrical", "electrician"],
    value: {
      reviewRequired: true,
      authority: "Department of Employment and Labour",
      scopeNote: "For electrical installation work performed as an electrical contractor, verify contractor registration and that a registered person is employed full-time or the contractor is registered in that capacity. Do not treat every general electrical task as installation work.",
      evidenceToCheck: ["Electrical contractor registration where the scope is electrical installation contracting", "Registered person evidence and scope of registration", "Relevant trade or competency evidence"],
    },
  },
  {
    match: ["plumbing", "plumber"],
    value: {
      reviewRequired: true,
      authority: "Plumbing Industry Registration Board (PIRB) — scope-dependent",
      scopeNote: "Check the exact plumbing work and applicable local/by-law or contractual requirements. PIRB registration is useful competency evidence but must not be represented as a universal statutory licence for every plumbing task.",
      evidenceToCheck: ["PIRB designation or registration where applicable", "Trade test / plumbing qualification", "Relevant scope and supervision evidence where applicable"],
    },
  },
  {
    match: ["gas"],
    value: {
      reviewRequired: true,
      authority: "SAQCC Gas / Department of Employment and Labour",
      scopeNote: "Gas appliance and gas-system installation/removal must be performed by an authorised person within the scope of their registration. Check the practitioner category and validity.",
      evidenceToCheck: ["Current SAQCC Gas authorised practitioner card", "Practitioner category matching the work", "Certificate of conformity capability for applicable installations"],
    },
  },
  {
    match: ["security", "security guard", "private investigator", "armed response"],
    value: {
      reviewRequired: true,
      authority: "Private Security Industry Regulatory Authority (PSiRA)",
      scopeNote: "Confirm whether the activity is a regulated security service. Persons and businesses rendering regulated security services must hold the applicable PSiRA registration before operating.",
      evidenceToCheck: ["Valid individual PSiRA registration", "Business/provider PSiRA registration where applicable", "Training and grade appropriate to the service"],
    },
  },
  {
    match: ["healthcare", "nurse", "nursing", "doctor", "medical", "physiotherapy", "psychology", "pharmacy"],
    value: {
      reviewRequired: true,
      authority: "Relevant statutory health professional council",
      scopeNote: "Identify the actual profession and verify registration with its statutory council. Examples include HPCSA, SANC, SAPC, AHPCSA and SAVC; do not accept a generic qualification as a substitute for required professional registration.",
      evidenceToCheck: ["Current registration with the relevant statutory council", "Professional category and scope of practice", "Annual status / practising status where applicable"],
    },
  },
  {
    match: ["engineering", "engineer", "professional engineer", "engineering technologist"],
    value: {
      reviewRequired: true,
      authority: "Engineering Council of South Africa (ECSA)",
      scopeNote: "Check whether the offered activity is identified engineering work requiring a registered person, and verify the ECSA category and scope relevant to the work.",
      evidenceToCheck: ["Current ECSA registration where required", "Registration category and discipline", "Scope of work / professional oversight arrangement"],
    },
  },
  {
    match: ["property practitioner", "estate agent", "real estate"],
    value: {
      reviewRequired: true,
      authority: "Property Practitioners Regulatory Authority (PPRA)",
      scopeNote: "For activities falling within the property-practitioner definition, verify the applicable registration and valid Fidelity Fund Certificate before the person practises.",
      evidenceToCheck: ["PPRA registration", "Valid Fidelity Fund Certificate where required", "Firm and candidate/practitioner status where applicable"],
    },
  },
];

export function getSkillRegulatoryReview(category: string, details?: unknown): SkillRegulatoryReview {
  const normalized = category.trim().toLocaleLowerCase("en-ZA");
  // AnySkill currently treats only the Driving skill as regulated. Licences and qualifications on all other skills are optional profile information and must not trigger regulatory approval checks.
  const match = normalized === "driving"
    ? REQUIREMENTS.find((entry) => entry.match.includes("driving"))
    : undefined;
  if (match?.match.includes("driving") || match?.match.includes("e-hailing")) {
    const data = details && typeof details === "object" && !Array.isArray(details) ? details as Record<string, unknown> : {};
    const serviceType = data.drivingServiceType;
    if (serviceType === "PASSENGER_E_HAILING") return { ...match.value, scopeNote: "Passenger transport for reward/e-hailing requires the applicable driver licence, PrDP and a valid operating licence for the vehicle. Verify vehicle safety requirements too. AnySkill must separately register its app and platform with the NPTR; passenger/e-hailing dispatch stays disabled until that registration is confirmed and trip-based pricing is implemented.", evidenceToCheck: ["Driver's Licence (required)", "Professional Driving Permit (PrDP) (required)", "Medical Certificate (optional)", "Valid operating licence for this vehicle", "Vehicle licence disc / registration and required safety equipment"] };
    if (serviceType === "DELIVERY") return { ...match.value, scopeNote: "Verify the delivery vehicle and goods class. A PrDP is required for the vehicle categories and goods transport covered by the National Road Traffic Act; operating permits may also apply to the vehicle and service.", evidenceToCheck: ["Driver's Licence (required)", "Professional Driving Permit (PrDP) (required)", "Medical Certificate (optional)", "Vehicle licence disc / registration", "Operating permit where applicable"] };
    if (serviceType === "OTHER") return { ...match.value, scopeNote: "Confirm the precise driving activity and vehicle class, then verify every permit required for that activity before approval.", evidenceToCheck: ["Driver's Licence (required)", "Professional Driving Permit (PrDP) (required)", "Medical Certificate (optional)", "Vehicle licence disc / registration"] };
  }
  return match ? { ...match.value, scopeNote: normalized === "driving" ? "Select the driving service type and confirm the applicable driver and vehicle documents before approval." : match.value.scopeNote, evidenceToCheck: [...match.value.evidenceToCheck] } : {
    reviewRequired: false,
    authority: "",
    scopeNote: "",
    evidenceToCheck: [],
  };
}

function southAfricanCalendarDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

function validExpiryDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function hasExpiredSkillEvidence(details: unknown, now = new Date()): boolean {
  if (!details || typeof details !== "object" || Array.isArray(details)) return false;
  const qualifications = (details as Record<string, unknown>).licencesQualifications;
  if (!Array.isArray(qualifications)) return false;
  const today = southAfricanCalendarDate(now);
  return qualifications.some((item) => item && typeof item === "object" && !Array.isArray(item)
    && String((item as Record<string, unknown>).name ?? "").trim().toLocaleLowerCase("en-ZA") !== "medical certificate"
    && validExpiryDate((item as Record<string, unknown>).expiryDate)
    && String((item as Record<string, unknown>).expiryDate) < today);
}

export type LicenceExpiryReminder = {
  qualificationKey: string;
  qualificationName: string;
  expiryDate: string;
  daysBeforeExpiry: number;
};

/** Return the nearest due threshold so a delayed worker does not flood providers with missed reminders. */
export function getLicenceExpiryReminders(category: string, details: unknown, now = new Date()): LicenceExpiryReminder[] {
  if (!getSkillRegulatoryReview(category, details).reviewRequired
    || !details || typeof details !== "object" || Array.isArray(details)) return [];
  const qualifications = (details as Record<string, unknown>).licencesQualifications;
  if (!Array.isArray(qualifications)) return [];
  const today = southAfricanCalendarDate(now);
  const todayUtc = Date.parse(`${today}T00:00:00.000Z`);
  const reminders: LicenceExpiryReminder[] = [];
  qualifications.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const qualification = item as Record<string, unknown>;
    const expiryDate = qualification.expiryDate;
    if (String(qualification.name ?? "").trim().toLocaleLowerCase("en-ZA") === "medical certificate") return;
    if (!validExpiryDate(expiryDate)) return;
    const daysUntilExpiry = Math.round((Date.parse(`${expiryDate}T00:00:00.000Z`) - todayUtc) / 86_400_000);
    const daysBeforeExpiry = daysUntilExpiry < 0 ? -1
      : daysUntilExpiry === 0 ? 0
      : daysUntilExpiry <= 1 ? 1
      : daysUntilExpiry <= 7 ? 7
      : daysUntilExpiry <= 30 ? 30
      : null;
    if (daysBeforeExpiry === null) return;
    const name = typeof qualification.name === "string" && qualification.name.trim()
      ? qualification.name.trim() : "Licence or qualification";
    const attachment = typeof qualification.attachmentUrl === "string" ? qualification.attachmentUrl.trim() : "";
    reminders.push({
      qualificationKey: (attachment || `${name}:${index}`).slice(0, 255),
      qualificationName: name.slice(0, 200), expiryDate, daysBeforeExpiry,
    });
  });
  return reminders;
}

export function isPassengerEHailingSkill(details: unknown): boolean {
  return Boolean(details && typeof details === "object" && !Array.isArray(details)
    && (details as Record<string, unknown>).drivingServiceType === "PASSENGER_E_HAILING");
}

export function isAnySkillEHailingEnabled(): boolean {
  const testingOverride = process.env.ANYSKILL_ENVIRONMENT?.trim().toLocaleLowerCase() === "testing"
    && process.env.ANYSKILL_EHAILING_TEST_MODE?.trim().toLocaleLowerCase() === "true";
  if (testingOverride) return true;

  return process.env.ANYSKILL_NPTR_REGISTERED?.trim().toLocaleLowerCase() === "true"
    && process.env.ANYSKILL_EHAILING_PRICING_READY?.trim().toLocaleLowerCase() === "true";
}

export function isJobAssessmentRequired(category: string): boolean {
  const normalized = category.trim().toLocaleLowerCase("en-ZA");
  return normalized !== "driving";
}

export function hasExpiredRegulatoryEvidence(category: string, details: unknown, now = new Date()): boolean {
  return getSkillRegulatoryReview(category, details).reviewRequired && hasExpiredSkillEvidence(details, now);
}
