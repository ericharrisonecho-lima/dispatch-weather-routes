/**
 * Mock adapter: answers the PlannerApi contract from local fixtures.
 * Deterministic by design: no network, no randomness, no clock reads.
 */
import {
  CORRIDOR_GRID,
  CORRIDOR_HOURS,
  EASTERN_TIME_WEST_EDGE_LNG,
  INDIANAPOLIS,
  ROUTE_FIXTURES,
  ST_LOUIS,
  STORM_FIXTURES,
  type PlaceFixture,
  type RouteFixture,
  type StormFixture,
} from "./fixtures";
import { degreeDistance, measureLine, pointAtMile } from "./geo";
import { RISK_LABEL, assessRisk, riskRank } from "./rules";
import {
  PlannerError,
  type ForecastCheckpoint,
  type CorridorCell,
  type CorridorWeather,
  type LngLat,
  type Place,
  type PlannerApi,
  type RiskLevel,
  type RouteAnalysis,
  type RouteOption,
  type TripRequest,
  type WeatherReading,
} from "./types";

const SUPPORTED_SPACING = [10, 25, 50];
const SAMPLE_PAIR = `${ST_LOUIS.name} to ${INDIANAPOLIS.name}`;

function normalize(text: string): string {
  return text.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
}

function matches(place: PlaceFixture, text: string): boolean {
  return place.aliases.includes(normalize(text));
}

function toPlace(place: PlaceFixture): Place {
  return { name: place.name, coordinates: place.coordinates, timeZone: place.timeZone };
}

function validateTrip(trip: TripRequest): number {
  const departMs = Date.parse(trip.departureAt);
  if (Number.isNaN(departMs)) {
    throw new PlannerError("invalid_trip", "Enter a valid departure date and time.");
  }
  if (!Number.isFinite(trip.cargoWeightLb) || trip.cargoWeightLb <= 0) {
    throw new PlannerError("invalid_trip", "Enter a cargo weight above 0 lb.");
  }
  if (!SUPPORTED_SPACING.includes(trip.checkpointSpacingMi)) {
    throw new PlannerError("invalid_trip", "Choose checkpoints every 10, 25 or 50 miles.");
  }
  const originOk = matches(ST_LOUIS, trip.origin);
  const destinationOk = matches(INDIANAPOLIS, trip.destination);
  if (!originOk || !destinationOk) {
    const unknown = [
      originOk ? null : `"${trip.origin.trim() || "From"}"`,
      destinationOk ? null : `"${trip.destination.trim() || "To"}"`,
    ].filter((name): name is string => name !== null);
    throw new PlannerError(
      "unsupported_location",
      `Sample mode only covers ${SAMPLE_PAIR}, so ${unknown.join(" and ")} can't be routed yet. Use the sample trip to continue.`,
    );
  }
  return departMs;
}

function minutesAtMile(route: RouteFixture, mile: number): number {
  for (let i = 1; i < route.pace.length; i++) {
    const from = route.pace[i - 1];
    const to = route.pace[i];
    if (!from || !to) continue;
    if (mile <= to[0]) {
      return from[1] + ((mile - from[0]) / (to[0] - from[0])) * (to[1] - from[1]);
    }
  }
  return route.durationMin;
}

function weatherAtMile(route: RouteFixture, mile: number): WeatherReading {
  const band = route.weatherBands.find((b) => mile >= b.fromMile && mile <= b.toMile);
  if (!band) return route.baseline;
  return { windMph: band.windMph, rainInPerHr: band.rainInPerHr, snowInPerHr: band.snowInPerHr };
}

function timeZoneAt(point: LngLat): string {
  return point[0] > EASTERN_TIME_WEST_EDGE_LNG ? INDIANAPOLIS.timeZone : ST_LOUIS.timeZone;
}

const isoAfter = (departMs: number, minutes: number) =>
  new Date(departMs + Math.round(minutes) * 60_000).toISOString();

type UnrankedRoute = Omit<RouteOption, "rank">;

function buildRoute(fixture: RouteFixture, trip: TripRequest, departMs: number): UnrankedRoute {
  const line = measureLine(fixture.path, fixture.distanceMi);
  const checkpoints: ForecastCheckpoint[] = [];
  for (
    let mile = trip.checkpointSpacingMi;
    mile < fixture.distanceMi;
    mile += trip.checkpointSpacingMi
  ) {
    const coordinates = pointAtMile(line, mile);
    const weather = weatherAtMile(fixture, mile);
    checkpoints.push({
      id: `${fixture.id}-${mile}`,
      mile,
      coordinates,
      arrivalAt: isoAfter(departMs, minutesAtMile(fixture, mile)),
      timeZone: timeZoneAt(coordinates),
      weather,
      cargoWeightLb: trip.cargoWeightLb,
      assessment: assessRisk(weather, trip.cargoWeightLb),
    });
  }

  // Route totals come from the weather bands, so they don't depend on checkpoint spacing.
  let severeMiles = 0;
  let noTravel = false;
  for (const band of fixture.weatherBands) {
    const level = assessRisk(band, trip.cargoWeightLb).level;
    if (level === "severe") severeMiles += band.toMile - band.fromMile;
    if (level === "no_travel") noTravel = true;
  }

  let highest: ForecastCheckpoint | null = null;
  for (const checkpoint of checkpoints) {
    if (!highest) {
      highest = checkpoint;
      continue;
    }
    const rank = riskRank(checkpoint.assessment.level);
    const best = riskRank(highest.assessment.level);
    if (rank > best || (rank === best && checkpoint.weather.windMph > highest.weather.windMph)) {
      highest = checkpoint;
    }
  }

  return {
    id: fixture.id,
    name: fixture.name,
    distanceMi: fixture.distanceMi,
    durationMin: fixture.durationMin,
    arrivalAt: isoAfter(departMs, fixture.durationMin),
    arrivalTimeZone: INDIANAPOLIS.timeZone,
    severeMiles,
    noTravel,
    geometry: fixture.path.map((p): LngLat => [p[0], p[1]]),
    labelCoordinates: pointAtMile(line, fixture.labelMile),
    checkpoints,
    highestRiskCheckpointMile: highest ? highest.mile : null,
  };
}

function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function describe(route: RouteOption, best: RouteOption): string {
  const worst = route.checkpoints.find((c) => c.mile === route.highestRiskCheckpointMile);
  const delta = route.durationMin - best.durationMin;
  const pace =
    delta === 0
      ? "takes the same time"
      : `is ${duration(Math.abs(delta))} ${delta < 0 ? "faster" : "slower"}`;
  const label = `Route ${route.id} (${route.name})`;
  if (route.noTravel) {
    const why = worst?.assessment
      ? ` ${worst.assessment?.reason} Worst checkpoint: mile ${worst.mile}.`
      : "";
    return `${label} is No Travel.${why}`;
  }
  if ((route.severeMiles ?? 0) > 0) {
    return `${label} ${pace} but crosses ${route.severeMiles} Severe miles.${worst?.assessment ? ` ${worst.assessment?.reason}` : ""}`;
  }
  return `${label} ${pace} with 0 Severe miles.`;
}

function explain(routes: RouteOption[]): RouteAnalysis["explanation"] {
  const best = routes[0];
  if (!best) return { summary: "No routes available.", points: [] };
  const peak = best.checkpoints.find((c) => c.mile === best.highestRiskCheckpointMile);
  const exposure = best.noTravel
    ? "Every route has a No Travel segment for this load, so none is safe to dispatch"
    : (best.severeMiles ?? 0) > 0
      ? `Route ${best.id} (${best.name}) has the fewest Severe miles (${best.severeMiles})`
      : `Route ${best.id} (${best.name}) is the safest option: 0 Severe miles${peak?.assessment ? `, peaking at ${RISK_LABEL[peak.assessment.level]}` : ""}`;
  return {
    summary: `${exposure}. Routes are ranked by No Travel segments first, then Severe miles, then drive time.`,
    points: routes.slice(1).map((route) => describe(route, best)),
  };
}

async function analyzeRoutes(trip: TripRequest): Promise<RouteAnalysis> {
  const departMs = validateTrip(trip);
  const ranked = ROUTE_FIXTURES.map((fixture) => buildRoute(fixture, trip, departMs))
    .sort(
      (a, b) =>
        Number(a.noTravel) - Number(b.noTravel) ||
        (a.severeMiles ?? 0) - (b.severeMiles ?? 0) ||
        a.durationMin - b.durationMin,
    )
    .map((route, index): RouteOption => ({ ...route, rank: index + 1 }));
  const recommended = ranked[0];
  if (!recommended) throw new PlannerError("unavailable", "No sample routes are available.");
  return {
    trip: { ...trip, origin: ST_LOUIS.name, destination: INDIANAPOLIS.name },
    origin: toPlace(ST_LOUIS),
    destination: toPlace(INDIANAPOLIS),
    routes: ranked,
    recommendedRouteId: recommended.id,
    explanation: explain(ranked),
    simulated: true,
  };
}

function stormWeatherAt(storm: StormFixture, point: LngLat, hour: number): WeatherReading | null {
  if (hour < storm.startsAtHour || hour >= storm.endsAtHour) return null;
  const strength =
    hour <= storm.peakUntilHour
      ? 1
      : (storm.endsAtHour - hour) / (storm.endsAtHour - storm.peakUntilHour);
  if (strength <= 0) return null;
  const elapsed = hour - storm.startsAtHour;
  const centre: LngLat = [
    storm.start[0] + storm.drift[0] * elapsed,
    storm.start[1] + storm.drift[1] * elapsed,
  ];
  const distance =
    storm.shape === "front" ? Math.abs(point[0] - centre[0]) : degreeDistance(point, centre);
  const ring = storm.rings.find((r) => distance < r.radiusDeg * strength);
  return ring ? ring.weather : null;
}

function cellLevelAt(point: LngLat, hour: number, cargoWeightLb: number): RiskLevel {
  let level: RiskLevel = "low";
  for (const storm of STORM_FIXTURES) {
    const weather = stormWeatherAt(storm, point, hour);
    if (!weather) continue;
    const next = assessRisk(weather, cargoWeightLb).level;
    if (riskRank(next) > riskRank(level)) level = next;
  }
  return level;
}

function corridorCellCentres(): { id: string; centre: LngLat }[] {
  const routePoints: LngLat[] = [];
  for (const fixture of ROUTE_FIXTURES) {
    const line = measureLine(fixture.path, fixture.distanceMi);
    for (let mile = 0; mile <= fixture.distanceMi; mile += 5)
      routePoints.push(pointAtMile(line, mile));
  }
  const { west, south, east, north, cellLng, cellLat, reachDeg } = CORRIDOR_GRID;
  const cells: { id: string; centre: LngLat }[] = [];
  const columns = Math.round((east - west) / cellLng);
  const rows = Math.round((north - south) / cellLat);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const centre: LngLat = [west + (column + 0.5) * cellLng, south + (row + 0.5) * cellLat];
      if (routePoints.some((p) => degreeDistance(p, centre) < reachDeg)) {
        cells.push({ id: `r${row}c${column}`, centre });
      }
    }
  }
  return cells;
}

async function getCorridorWeather(trip: TripRequest): Promise<CorridorWeather> {
  validateTrip(trip);
  const { cellLng, cellLat } = CORRIDOR_GRID;
  const cells = corridorCellCentres().map(({ id, centre }): CorridorCell => {
    const hourly: RiskLevel[] = [];
    for (let hour = 0; hour <= CORRIDOR_HOURS; hour++) {
      hourly.push(cellLevelAt(centre, hour, trip.cargoWeightLb));
    }
    return {
      id,
      bounds: [
        centre[0] - cellLng / 2,
        centre[1] - cellLat / 2,
        centre[0] + cellLng / 2,
        centre[1] + cellLat / 2,
      ],
      hourly,
    };
  });
  return { maxHour: CORRIDOR_HOURS, cells, simulated: true };
}

export const mockPlannerAdapter: PlannerApi = {
  mode: "sample",
  analyzeRoutes,
  getCorridorWeather,
};
