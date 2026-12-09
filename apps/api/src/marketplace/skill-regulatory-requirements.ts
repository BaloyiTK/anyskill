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
      scopeNote: "Confirm the actual service type. Passenger transport for reward/e-hailing requires the applicable driver permit and a valid operating licence for the vehicle. Delivery and other driving work have different vehicle- and goods-class requirements. AnySkill platform registration is a separate platform-level obligation.",
      evidenceToCheck: ["Relevant driving licence", "PrDP where required for the vehicle/service class", "Vehicle operating licence for passenger/e-hailing services", "Vehicle documents and required safety equipment where applicable"],
    },
  },
  {
    match: ["electrical"],
    value: {
      reviewRequired: true,
      authority: "Department of Employment and Labour",
      scopeNote: "For electrical installation work performed as an electrical contractor, verify contractor registration and that a registered person is employed full-time or the contractor is registered in that capacity. Do not treat every general electrical task as installation work.",
      evidenceToCheck: ["Electrical contractor registration where the scope is electrical installation contracting", "Registered person evidence and scope of registration", "Relevant trade or competency evidence"],
    },
  },
  {
    match: ["plumbing"],
    value: {
      reviewRequired: true,
      authority: "Plumbing Industry Registration Board (PIRB) — scope-dependent",
      scopeNote: "Check the exact plumbing work and applicable local/by-law or contractual requirements. PIRB registration is useful competency evidence but must not be represented as a universal statutory licence for every plumbing task.",
      evidenceToCheck: ["PIRB designation or registration where applicable", "Trade test / plumbing qualification", "Relevant scope and supervision evidence where applicable"],
    },
  },
  {
    match: ["gas installation", "gas installer", "gas practitioner"],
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
    match: ["engineering", "professional engineer", "engineering technologist"],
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

export function getSkillRegulatoryReview(category: string): SkillRegulatoryReview {
  const normalized = category.trim().toLocaleLowerCase("en-ZA");
  const match = REQUIREMENTS.find((entry) => entry.match.some((term) => normalized.includes(term)));
  return match ? { ...match.value, evidenceToCheck: [...match.value.evidenceToCheck] } : {
    reviewRequired: false,
    authority: "",
    scopeNote: "",
    evidenceToCheck: [],
  };
}
