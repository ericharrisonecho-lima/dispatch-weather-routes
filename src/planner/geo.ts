import type { LngLat } from "./types";

const EARTH_RADIUS_MI = 3958.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function haversineMi(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.sqrt(h));
}

export interface MeasuredLine {
  points: readonly LngLat[];
  /** Mile marker at each point, scaled so the last point sits at the route's stated length. */
  miles: number[];
}

export function measureLine(points: readonly LngLat[], totalMiles: number): MeasuredLine {
  const raw: number[] = [0];
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const next = points[i];
    if (prev && next) sum += haversineMi(prev, next);
    raw.push(sum);
  }
  const scale = sum > 0 ? totalMiles / sum : 1;
  return { points, miles: raw.map((m) => m * scale) };
}

export function pointAtMile(line: MeasuredLine, mile: number): LngLat {
  const first = line.points[0];
  if (!first) return [0, 0];
  for (let i = 1; i < line.points.length; i++) {
    const a = line.points[i - 1];
    const b = line.points[i];
    const ma = line.miles[i - 1];
    const mb = line.miles[i];
    if (!a || !b || ma === undefined || mb === undefined) continue;
    if (mile <= mb) {
      const t = mb > ma ? Math.max(0, (mile - ma) / (mb - ma)) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  return line.points[line.points.length - 1] ?? first;
}

/** Flat-map distance in degrees, with longitude shrunk for latitude. Good enough for cell picking. */
export function degreeDistance(a: LngLat, b: LngLat): number {
  const dLng = (a[0] - b[0]) * Math.cos(rad((a[1] + b[1]) / 2));
  return Math.hypot(dLng, a[1] - b[1]);
}
