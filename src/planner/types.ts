/**
 * Planner data contract. These types describe what the UI needs from a routing
 * backend; the mock adapter and any future REST adapter both return them.
 */

/** [longitude, latitude] in WGS84. */
export type LngLat = readonly [number, number];

export type RiskLevel = "low" | "moderate" | "high" | "severe" | "no_travel";

export type CheckpointSpacingMi = 10 | 25 | 50;

export interface TripRequest {
  origin: string;
  destination: string;
  /** Departure instant, ISO 8601 in UTC. */
  departureAt: string;
  cargoWeightLb: number;
  checkpointSpacingMi: CheckpointSpacingMi;
  demo?: boolean;
}

export interface Place {
  name: string;
  coordinates: LngLat;
  /** IANA time zone used to display local times at this place. */
  timeZone: string;
}

export interface WeatherReading {
  /** Sustained wind speed. */
  windMph: number;
  rainInPerHr: number;
  snowInPerHr: number;
}

export type RiskFactor = "wind" | "rain" | "snow" | "none";

export interface RiskAssessment {
  level: RiskLevel;
  factor: RiskFactor;
  /** What the driver or dispatcher should do. */
  decision: string;
  /** Which rule produced the level. */
  reason: string;
}

interface PlannedCheckpoint {
  id: string;
  mile: number;
  coordinates: LngLat;
  /** Arrival instant, ISO 8601 in UTC. */
  arrivalAt: string;
  timeZone: string;
  cargoWeightLb: number;
}

export interface ForecastCheckpoint extends PlannedCheckpoint {
  weather: Omit<WeatherReading, "rainInPerHr" | "snowInPerHr"> & {
    rainInPerHr: number | null;
    snowInPerHr: number | null;
  };
  source?: "nws_wind" | "nws_grid";
  assessment: RiskAssessment;
}

export type Checkpoint =
  | ForecastCheckpoint
  | (PlannedCheckpoint & {
      source: "unavailable";
      weather: null;
      assessment: null;
    });

export interface RouteOption {
  id: string;
  name: string;
  /** 1-based position in the dispatch ranking. */
  rank: number;
  distanceMi: number;
  durationMin: number;
  arrivalAt: string;
  arrivalTimeZone: string;
  severeMiles: number | null;
  highMiles?: number | null;
  averageRisk?: number | null;
  weatherUnavailable?: boolean;
  riskSegments?: { level: RiskLevel | null; geometry: LngLat[] }[];
  checkpointCount?: number;
  fullWeatherCount?: number;
  windOnlyCount?: number;
  truckRestriction?: boolean;
  noTravel: boolean;
  geometry: LngLat[];
  /** Where to place this route's name badge on the map. */
  labelCoordinates: LngLat;
  /** Checkpoints in travel order. */
  checkpoints: Checkpoint[];
  /** Mile of the checkpoint that needs the strongest action, if any checkpoint exists. */
  highestRiskCheckpointMile: number | null;
}

export interface RouteAnalysis {
  trip: TripRequest;
  origin: Place;
  destination: Place;
  /** Routes in ranked order, best first. */
  routes: RouteOption[];
  recommendedRouteId: string | null;
  explanation: { summary: string; points: string[] };
  /** True when routes and weather are simulated rather than live. */
  simulated: boolean;
}

export interface CorridorCell {
  id: string;
  /** [west, south, east, north] */
  bounds: readonly [number, number, number, number];
  /** Risk level per hour offset from departure; index 0 is the departure hour. */
  hourly: (RiskLevel | null)[];
}

export interface CorridorWeather {
  source?: "open_meteo" | "nws_wind" | "demo";
  /** Last hour offset available (inclusive). */
  maxHour: number;
  cells: CorridorCell[];
  simulated: boolean;
}

export type PlannerErrorCode =
  "unsupported_location" | "ambiguous_location" | "invalid_trip" | "unavailable";

export interface LocationChoices {
  field: "origin" | "destination";
  choices: string[];
}

export class PlannerError extends Error {
  readonly code: PlannerErrorCode;
  constructor(
    code: PlannerErrorCode,
    message: string,
    readonly locationChoices?: LocationChoices,
  ) {
    super(message);
    this.name = "PlannerError";
    this.code = code;
  }
}

/** The only surface the UI talks to. Implement this to plug in a real backend. */
export interface PlannerApi {
  readonly mode: "sample" | "live";
  getRoadOptions?(trip: TripRequest): Promise<RouteAnalysis>;
  analyzeRoutes(trip: TripRequest): Promise<RouteAnalysis>;
  getCorridorWeather(trip: TripRequest): Promise<CorridorWeather>;
}
