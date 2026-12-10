const SEEKER_TRADE_NAMES: Record<string, string> = {
  plumbing: "Plumber",
  cleaning: "Cleaner",
  electrical: "Electrician",
  electrics: "Electrician",
  driving: "Driver",
  painting: "Painter",
  decorating: "Decorator",
  gardening: "Gardener",
  landscaping: "Landscaper",
  carpentry: "Carpenter",
  photography: "Photographer",
  videography: "Videographer",
  teaching: "Teacher",
  tutoring: "Tutor",
  building: "Builder",
  construction: "Builder",
  roofing: "Roofer",
  plastering: "Plasterer",
  tiling: "Tiler",
  welding: "Welder",
  catering: "Caterer",
  baking: "Baker",
  cooking: "Cook",
  sewing: "Tailor",
  tailoring: "Tailor",
  hairdressing: "Hairdresser",
  barbering: "Barber",
  barber: "Barber",
  makeup: "Makeup Artist",
  "make-up": "Makeup Artist",
  beauty: "Beautician",
  security: "Security Guard",
  delivery: "Delivery Driver",
  courier: "Courier",
  moving: "Mover",
  mechanics: "Mechanic",
  mechanical: "Mechanic",
  automotive: "Mechanic",
  "it support": "IT Technician",
  "computer repair": "Computer Technician",
  "web development": "Web Developer",
  "software development": "Software Developer",
  accounting: "Accountant",
  bookkeeping: "Bookkeeper",
  massage: "Massage Therapist",
  engineering: "Engineer",
  consulting: "Consultant",
  marketing: "Marketer",
  training: "Trainer",
  flooring: "Flooring Installer",
  fencing: "Fencer",
  paving: "Paver",
  scaffolding: "Scaffolder",
};

const normalizeSkillLabel = (value: string) =>
  value.trim().toLocaleLowerCase("en-ZA").replace(/\s+/g, " ");

export function skillDisplayNameForSeeker(category: string): string {
  const normalized = normalizeSkillLabel(category);
  const exact = SEEKER_TRADE_NAMES[normalized];
  if (exact) return exact;

  // Most English service categories ending in "-ing" describe the trade;
  // present the corresponding professional name without changing the category.
  if (normalized.endsWith("ing") && normalized.length > 4) {
    const stem = normalized.slice(0, -3);
    return stem.charAt(0).toLocaleUpperCase("en-ZA") + stem.slice(1) + "er";
  }
  return category.trim();
}

export function canonicalSkillCategoryForSeekerQuery(query: string): string {
  const normalized = normalizeSkillLabel(query);
  const match = Object.entries(SEEKER_TRADE_NAMES).find(([, displayName]) =>
    normalizeSkillLabel(displayName) === normalized,
  );
  return match?.[0] ?? query.trim();
}
