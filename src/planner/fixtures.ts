/**
 * Typed sample data for the mock adapter: one corridor, three routes, fixed
 * weather. Nothing here is random, so every run gives the same decisions.
 */
import type { LngLat, Place, WeatherReading } from "./types";

export interface PlaceFixture extends Place {
  aliases: readonly string[];
}

export const ST_LOUIS: PlaceFixture = {
  name: "St. Louis, MO",
  coordinates: [-90.199, 38.627],
  timeZone: "America/Chicago",
  aliases: ["st louis mo", "st louis", "saint louis mo", "saint louis", "st louis missouri"],
};

export const INDIANAPOLIS: PlaceFixture = {
  name: "Indianapolis, IN",
  coordinates: [-86.158, 39.768],
  timeZone: "America/Indiana/Indianapolis",
  aliases: ["indianapolis in", "indianapolis", "indianapolis indiana", "indy"],
};

/** West of this longitude the corridor is on Central time; east of it, Eastern. */
export const EASTERN_TIME_WEST_EDGE_LNG = -87.53;

export interface WeatherBand extends WeatherReading {
  /** Inclusive mile range the reading applies to. */
  fromMile: number;
  toMile: number;
}

export interface RouteFixture {
  id: string;
  name: string;
  distanceMi: number;
  durationMin: number;
  /** [mile, minutes after departure] anchors; pace is linear between them. */
  pace: readonly (readonly [number, number])[];
  path: readonly LngLat[];
  labelMile: number;
  baseline: WeatherReading;
  weatherBands: readonly WeatherBand[];
}

const I70_TO_EFFINGHAM: LngLat[] = [
  [-90.199, 38.627],
  [-90.03, 38.66],
  [-89.78, 38.75],
  [-89.55, 38.8],
  [-89.41, 38.88],
  [-89.09, 38.97],
  [-88.85, 39.03],
  [-88.54, 39.12],
];

const I74_CHAMPAIGN_TO_INDIANAPOLIS: LngLat[] = [
  [-88.24, 40.12],
  [-87.95, 40.13],
  [-87.63, 40.13],
  [-87.39, 40.14],
  [-87.15, 40.1],
  [-86.9, 40.04],
  [-86.7, 39.95],
  [-86.54, 39.88],
  [-86.4, 39.84],
  [-86.25, 39.8],
  [-86.158, 39.768],
];

export const ROUTE_FIXTURES: readonly RouteFixture[] = [
  {
    id: "A",
    name: "I-70 direct",
    distanceMi: 245,
    durationMin: 250,
    pace: [
      [0, 0],
      [245, 250],
    ],
    path: [
      ...I70_TO_EFFINGHAM,
      [-88.25, 39.2],
      [-87.99, 39.3],
      [-87.69, 39.38],
      [-87.41, 39.43],
      [-87.13, 39.47],
      [-86.79, 39.52],
      [-86.52, 39.6],
      [-86.33, 39.69],
      [-86.158, 39.768],
    ],
    labelMile: 185,
    baseline: { windMph: 14, rainInPerHr: 0, snowInPerHr: 0 },
    weatherBands: [
      { fromMile: 80, toMile: 129, windMph: 22, rainInPerHr: 0, snowInPerHr: 0.2 },
      { fromMile: 130, toMile: 155, windMph: 28, rainInPerHr: 0, snowInPerHr: 1.2 },
      { fromMile: 156, toMile: 190, windMph: 24, rainInPerHr: 0, snowInPerHr: 0.3 },
    ],
  },
  {
    id: "B",
    name: "via Champaign",
    distanceMi: 300,
    durationMin: 320,
    pace: [
      [0, 0],
      [300, 320],
    ],
    path: [
      ...I70_TO_EFFINGHAM,
      [-88.48, 39.3],
      [-88.37, 39.48],
      [-88.31, 39.68],
      [-88.28, 39.8],
      [-88.26, 39.98],
      ...I74_CHAMPAIGN_TO_INDIANAPOLIS,
    ],
    labelMile: 140,
    baseline: { windMph: 13, rainInPerHr: 0, snowInPerHr: 0 },
    weatherBands: [
      { fromMile: 95, toMile: 150, windMph: 21, rainInPerHr: 0.12, snowInPerHr: 0 },
      { fromMile: 165, toMile: 185, windMph: 38, rainInPerHr: 0.05, snowInPerHr: 0 },
      { fromMile: 186, toMile: 230, windMph: 24, rainInPerHr: 0, snowInPerHr: 0 },
    ],
  },
  {
    id: "C",
    name: "via Bloomington",
    distanceMi: 330,
    durationMin: 340,
    pace: [
      [0, 0],
      [175, 165],
      [330, 340],
    ],
    path: [
      [-90.199, 38.627],
      [-90.12, 38.74],
      [-89.95, 38.89],
      [-89.75, 39.05],
      [-89.66, 39.18],
      [-89.62, 39.45],
      [-89.63, 39.72],
      [-89.5, 39.95],
      [-89.37, 40.15],
      [-89.2, 40.3],
      [-89.02, 40.47],
      [-88.76, 40.35],
      [-88.64, 40.24],
      [-88.4, 40.19],
      ...I74_CHAMPAIGN_TO_INDIANAPOLIS,
    ],
    labelMile: 62,
    baseline: { windMph: 15, rainInPerHr: 0, snowInPerHr: 0 },
    weatherBands: [
      { fromMile: 110, toMile: 144, windMph: 33, rainInPerHr: 0.02, snowInPerHr: 0 },
      { fromMile: 145, toMile: 164, windMph: 45, rainInPerHr: 0.02, snowInPerHr: 0 },
      { fromMile: 165, toMile: 185, windMph: 46, rainInPerHr: 0.04, snowInPerHr: 0 },
      { fromMile: 186, toMile: 200, windMph: 45, rainInPerHr: 0.03, snowInPerHr: 0 },
      { fromMile: 201, toMile: 240, windMph: 31, rainInPerHr: 0, snowInPerHr: 0 },
    ],
  },
];

/** A weather system drifting across the corridor, used for the hourly overlay. */
export interface StormFixture {
  id: string;
  shape: "cell" | "front";
  /** Centre at hour 0. */
  start: LngLat;
  /** Degrees moved per hour. */
  drift: LngLat;
  startsAtHour: number;
  /** Full strength until this hour, then fades. */
  peakUntilHour: number;
  endsAtHour: number;
  /** Innermost first: within this many degrees of the centre, this weather applies. */
  rings: readonly { radiusDeg: number; weather: WeatherReading }[];
}

export const CORRIDOR_HOURS = 48;
export const CORRIDOR_GRID = {
  west: -90.5,
  south: 38.4,
  east: -85.75,
  north: 40.8,
  cellLng: 0.25,
  cellLat: 0.2,
  /** Keep cells whose centre is within this many degrees of a route. */
  reachDeg: 0.3,
} as const;

export const STORM_FIXTURES: readonly StormFixture[] = [
  {
    id: "prairie-wind",
    shape: "cell",
    start: [-89.08, 40.38],
    drift: [0.12, 0.005],
    startsAtHour: 0,
    peakUntilHour: 8,
    endsAtHour: 16,
    rings: [
      { radiusDeg: 0.32, weather: { windMph: 46, rainInPerHr: 0.04, snowInPerHr: 0 } },
      { radiusDeg: 0.7, weather: { windMph: 38, rainInPerHr: 0.03, snowInPerHr: 0 } },
      { radiusDeg: 1.0, weather: { windMph: 24, rainInPerHr: 0, snowInPerHr: 0 } },
    ],
  },
  {
    id: "wabash-snow",
    shape: "cell",
    start: [-88.2, 39.32],
    drift: [0.15, 0],
    startsAtHour: 0,
    peakUntilHour: 6,
    endsAtHour: 14,
    rings: [
      { radiusDeg: 0.22, weather: { windMph: 28, rainInPerHr: 0, snowInPerHr: 1.2 } },
      { radiusDeg: 0.4, weather: { windMph: 25, rainInPerHr: 0, snowInPerHr: 0.7 } },
      { radiusDeg: 0.7, weather: { windMph: 22, rainInPerHr: 0, snowInPerHr: 0.2 } },
    ],
  },
  {
    id: "rain-front",
    shape: "front",
    start: [-91.2, 39.5],
    drift: [0.3, 0],
    startsAtHour: 20,
    peakUntilHour: 34,
    endsAtHour: 40,
    rings: [
      { radiusDeg: 0.25, weather: { windMph: 26, rainInPerHr: 0.35, snowInPerHr: 0 } },
      { radiusDeg: 0.6, weather: { windMph: 21, rainInPerHr: 0.15, snowInPerHr: 0 } },
    ],
  },
  {
    id: "late-snow",
    shape: "cell",
    start: [-90.4, 39.0],
    drift: [0.2, 0.02],
    startsAtHour: 36,
    peakUntilHour: 46,
    endsAtHour: 49,
    rings: [
      { radiusDeg: 0.25, weather: { windMph: 30, rainInPerHr: 0, snowInPerHr: 1.1 } },
      { radiusDeg: 0.5, weather: { windMph: 24, rainInPerHr: 0, snowInPerHr: 0.6 } },
      { radiusDeg: 0.8, weather: { windMph: 20, rainInPerHr: 0, snowInPerHr: 0.2 } },
    ],
  },
];
