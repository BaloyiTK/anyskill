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

// Shared display-only translation; stored Provider categories remain canonical.
export { skillDisplayNameForSeeker as skillDisplayNameForSeekerMap } from "./skill-display";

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

/** Stable per-skill accent so every trade is identifiable across map cards. */
export function skillBorderColorFor(category: string): string {
  let hash = 0;
  const normalized = category.trim().toLocaleLowerCase("en-ZA");
  // Keep these commonly paired trades unmistakably different.
  const distinctTradeHues: Record<string, number> = {
    plumbing: 214,
    plumber: 214,
    driving: 28,
    driver: 28,
  };
  const fixedHue = distinctTradeHues[normalized];
  if (fixedHue !== undefined) return `hsl(${fixedHue}, 72%, 42%)`;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0;
  }
  return `hsl(${hash % 360}, 64%, 42%)`;
}
