export type RouteCoordinate = { latitude: number; longitude: number };

type RoutePosition = {
  coordinate: RouteCoordinate;
  distanceAlongRoute: number;
  heading: number;
  distanceFromRoute: number;
};

const radians = (value: number) => value * Math.PI / 180;
const degrees = (value: number) => value * 180 / Math.PI;

function distanceMetres(a: RouteCoordinate, b: RouteCoordinate) {
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const dLat = lat2 - lat1;
  const dLng = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export function bearingBetween(from: RouteCoordinate, to: RouteCoordinate) {
  const lat1 = radians(from.latitude);
  const lat2 = radians(to.latitude);
  const dLng = radians(to.longitude - from.longitude);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (degrees(Math.atan2(y, x)) + 360) % 360;
}

function routeLengths(route: RouteCoordinate[]) {
  const lengths: number[] = [0];
  for (let i = 1; i < route.length; i += 1) {
    const previous = route[i - 1];
    const current = route[i];
    // Preserve the index alignment while safely handling an unexpected sparse route.
    lengths.push(previous && current ? (lengths[i - 1] ?? 0) + distanceMetres(previous, current) : (lengths[i - 1] ?? 0));
  }
  return lengths;
}

/** Project a GPS fix onto the nearest route segment so the vehicle stays on the rendered road. */
export function projectToRoute(point: RouteCoordinate, route: RouteCoordinate[]): RoutePosition | null {
  if (route.length < 2) return null;
  const latScale = 111320;
  const lngScale = 111320 * Math.cos(radians(point.latitude));
  const lengths = routeLengths(route);
  let best: RoutePosition | null = null;
  let bestSquared = Number.POSITIVE_INFINITY;

  for (let i = 0; i < route.length - 1; i += 1) {
    const a = route[i];
    const b = route[i + 1];
    if (!a || !b) continue;
    const ax = (a.longitude - point.longitude) * lngScale;
    const ay = (a.latitude - point.latitude) * latScale;
    const bx = (b.longitude - point.longitude) * lngScale;
    const by = (b.latitude - point.latitude) * latScale;
    const dx = bx - ax;
    const dy = by - ay;
    const denominator = dx * dx + dy * dy;
    const t = denominator === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denominator));
    const x = ax + dx * t;
    const y = ay + dy * t;
    const squared = x * x + y * y;
    if (squared < bestSquared) {
      const startLength = lengths[i] ?? 0;
      const endLength = lengths[i + 1] ?? startLength;
      const segmentLength = endLength - startLength;
      bestSquared = squared;
      best = {
        coordinate: { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t },
        distanceAlongRoute: startLength + segmentLength * t,
        heading: bearingBetween(a, b),
        distanceFromRoute: Math.sqrt(squared),
      };
    }
  }
  return best;
}

/** Read a coordinate and road heading at a distance along the route. */
export function positionAlongRoute(route: RouteCoordinate[], distanceAlongRoute: number): RoutePosition | null {
  if (route.length < 2) return null;
  const lengths = routeLengths(route);
  const total = lengths[lengths.length - 1] ?? 0;
  const distance = Math.max(0, Math.min(total, distanceAlongRoute));
  let index = 0;
  while (index < lengths.length - 2 && (lengths[index + 1] ?? 0) < distance) index += 1;
  const a = route[index];
  const b = route[index + 1];
  if (!a || !b) return null;
  const startLength = lengths[index] ?? 0;
  const endLength = lengths[index + 1] ?? startLength;
  const segmentLength = endLength - startLength;
  const t = segmentLength === 0 ? 0 : (distance - startLength) / segmentLength;
  return {
    coordinate: { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t },
    distanceAlongRoute: distance,
    heading: bearingBetween(a, b),
    distanceFromRoute: 0,
  };
}

/** Interpolate between two GPS fixes by travelling along the route, not across corners. */
export function interpolateAlongRoute(route: RouteCoordinate[], from: RouteCoordinate, to: RouteCoordinate, progress: number): RoutePosition | null {
  const start = projectToRoute(from, route);
  const end = projectToRoute(to, route);
  if (!start || !end) return null;
  return positionAlongRoute(route, start.distanceAlongRoute + (end.distanceAlongRoute - start.distanceAlongRoute) * Math.max(0, Math.min(1, progress)));
}
