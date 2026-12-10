export type WelcomeMapMarker = {
  id: string;
  coordinates: { latitude: number; longitude: number };
  skills: string[];
  distanceKm: number;
};

export type WelcomeMapProps = {
  center: { latitude: number; longitude: number };
  zoom: number;
  radiusKm: number;
  seekerLocation: { latitude: number; longitude: number } | null;
  markers: WelcomeMapMarker[];
  selectedMarkerId: string | null;
  onSelectMarker: (id: string | null) => void;
};

// Seeker-facing map cards describe the Provider's trade as a person, while
// Provider skill management keeps the canonical category (for example, Plumbing).
export function skillDisplayNameForSeekerMap(category: string): string {
  const normalized = category.trim().toLocaleLowerCase("en-ZA");
  if (normalized === "plumbing") return "Plumber";
  return category;
}

export function skillIconFor(category: string): string {
  const value = category.trim().toLocaleLowerCase("en-ZA");
  if (/paint|decorat/.test(value)) return "🎨";
  if (/electric|solar|wiring/.test(value)) return "⚡";
  if (/plumb/.test(value)) return "🔧";
  if (/driv|chauffeur|transport/.test(value)) return "🚗";
  if (/clean/.test(value)) return "🧹";
  if (/garden|landscap/.test(value)) return "🌿";
  if (/cook|chef|cater/.test(value)) return "🍳";
  if (/build|brick|mason|carpent/.test(value)) return "🧱";
  if (/hair|beauty|barber/.test(value)) return "✂️";
  return "🛠️";
}
